[English](https://github.com/SapiensStack/sabio/blob/main/packages/cluster-service/README.md) · **简体中文**

# cluster-service

Sabio HDBSCAN 聚类微服务，供全局引擎调用。

## 环境要求

Python 3.11+

## 安装

```bash
cd packages/cluster-service
pip install -r requirements.txt
```

## 启动

```bash
python main.py
```

后台运行（pm2）：

```bash
pm2 start python --name cluster-service \
  --cwd /path/to/packages/cluster-service \
  -- main.py
```

## 接口

### POST /cluster

执行 HDBSCAN 聚类。

**请求：**
```json
{
  "vectors": [[...], [...], ...],
  "min_cluster_size": 5,
  "min_samples": null,
  "cluster_selection_epsilon": 0.45
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `vectors` | `float[][]` | 必填 | 向量列表（消息向量 + 种子点向量），顺序与调用方保持一致 |
| `min_cluster_size` | `int` | `5` | 最小 cluster 规模，最小为 2 |
| `min_samples` | `int \| null` | `null` | 噪声灵敏度，null 时等于 min_cluster_size |
| `cluster_selection_epsilon` | `float` | `0.0` | 强制合并距离 < epsilon 的子簇，0.0 表示不启用 |

**响应：**
```json
{
  "labels": [0, 0, 1, -1, 1],
  "n_clusters": 2,
  "n_noise": 1
}
```

| 字段 | 说明 |
|------|------|
| `labels` | 与输入 vectors 顺序对应，`-1` = 噪声点，`>= 0` = cluster id |
| `n_clusters` | 发现的 cluster 数量（不含噪声） |
| `n_noise` | 噪声点数量 |

### GET /health

健康检查。

```json
{"status": "ok", "service": "cluster-service"}
```

## 注意事项

- 调用方负责区分消息向量和种子点向量（建议种子点附在末尾，记录各自的索引范围）
- 向量数量 < `min_cluster_size` 时，所有向量直接标为 `-1`，不执行聚类
- `metric` 使用欧式距离；bge-m3 输出向量已 L2 归一化，欧式距离与余弦距离单调等价
- `cluster_selection_epsilon` 与余弦相似度的换算关系：`epsilon = sqrt(2 * (1 - cos_sim))`
  - cos_sim=0.90 → epsilon≈0.45（推荐起始值，对应"强相关"阈值）
  - cos_sim=0.85 → epsilon≈0.55
  - cos_sim=0.95 → epsilon≈0.32
  - 值越大噪声越少，但过大会把不同 topic 的消息合并成一个 cluster
