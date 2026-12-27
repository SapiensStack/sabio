"""
Sabio HDBSCAN 聚类微服务

职责：
  接收消息向量（含种子点向量），执行 HDBSCAN 聚类，返回每条向量的 cluster label。

接口：
  POST /cluster  - 执行聚类
  GET  /health   - 健康检查

label 说明：
  -1  = 噪声点（未归属任何 cluster）
  >=0 = cluster id（相同 label 的向量属于同一 cluster）
"""

import logging
from typing import Any

import numpy as np
import hdbscan
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="Sabio Cluster Service", version="1.0.0")


# ── 请求 / 响应模型 ──────────────────────────────────────────────────────────

class ClusterRequest(BaseModel):
    """聚类请求。

    vectors: 所有向量列表（消息向量 + 种子点向量），顺序与调用方保持一致。
             种子点向量建议附在列表末尾，调用方自行区分。
    min_cluster_size: HDBSCAN min_cluster_size 参数，最小 cluster 规模。
    min_samples: HDBSCAN min_samples 参数，控制噪声点灵敏度，默认与 min_cluster_size 一致。
    """
    vectors: list[list[float]] = Field(..., description="向量列表，每条为 float[]")
    min_cluster_size: int = Field(default=5, ge=2, description="最小 cluster 规模")
    min_samples: int | None = Field(default=None, description="噪声灵敏度，默认等于 min_cluster_size")
    cluster_selection_epsilon: float = Field(default=0.0, ge=0.0, description="强制合并距离 < epsilon 的子簇，0.0 表示不启用")


class ClusterResponse(BaseModel):
    """聚类结果。

    labels: 与输入 vectors 顺序对应，-1 表示噪声点，>=0 表示 cluster id。
    n_clusters: 发现的 cluster 数量（不含噪声）。
    n_noise: 噪声点数量。
    """
    labels: list[int]
    n_clusters: int
    n_noise: int


# ── 路由 ────────────────────────────────────────────────────────────────────

@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "cluster-service"}


@app.post("/cluster", response_model=ClusterResponse)
def cluster(req: ClusterRequest) -> ClusterResponse:
    if len(req.vectors) == 0:
        raise HTTPException(status_code=400, detail="vectors 不能为空")

    if len(req.vectors) < req.min_cluster_size:
        # 向量数量不足以形成任何 cluster，全部标为噪声点
        logger.info(
            f"向量数量 {len(req.vectors)} < min_cluster_size {req.min_cluster_size}，全部标为噪声点"
        )
        return ClusterResponse(
            labels=[-1] * len(req.vectors),
            n_clusters=0,
            n_noise=len(req.vectors),
        )

    min_samples = req.min_samples if req.min_samples is not None else req.min_cluster_size

    logger.info(
        f"开始聚类：vectors={len(req.vectors)} dims={len(req.vectors[0])} "
        f"min_cluster_size={req.min_cluster_size} min_samples={min_samples}"
    )

    matrix = np.array(req.vectors, dtype=np.float32)

    # ── 临时调试：打印距离分布 ──
    from scipy.spatial.distance import pdist
    dists = pdist(matrix, metric='euclidean')
    logger.info(
        f"[DEBUG] 距离分布 n_pairs={len(dists)} "
        f"min={dists.min():.4f} p10={np.percentile(dists,10):.4f} "
        f"p25={np.percentile(dists,25):.4f} p50={np.percentile(dists,50):.4f} "
        f"p75={np.percentile(dists,75):.4f} p90={np.percentile(dists,90):.4f} "
        f"max={dists.max():.4f}"
    )
    # ──────────────────────────────

    clusterer = hdbscan.HDBSCAN(
        min_cluster_size=req.min_cluster_size,
        min_samples=min_samples,
        metric="euclidean",
        cluster_selection_epsilon=req.cluster_selection_epsilon,
        core_dist_n_jobs=-1,
    )
    labels: list[int] = clusterer.fit_predict(matrix).tolist()

    n_clusters = len(set(l for l in labels if l >= 0))
    n_noise = labels.count(-1)

    logger.info(f"聚类完成：clusters={n_clusters} noise={n_noise}")

    return ClusterResponse(labels=labels, n_clusters=n_clusters, n_noise=n_noise)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)
