**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/cluster-service/README.zh-CN.md)

# cluster-service

The Sabio global engine uses this Python service for HDBSCAN clustering.

## Environmental requirements

Python 3.11+

## Install

```bash
cd packages/cluster-service
pip install -r requirements.txt
```

## Start

```bash
python main.py
```

To run in the background with PM2, use the following command.

```bash
pm2 start python --name cluster-service \
  --cwd /path/to/packages/cluster-service \
  -- main.py
```

## API

### POST /cluster

Cluster a sequence of message and seed vectors with HDBSCAN.

**request:**
```json
{
  "vectors": [[...], [...], ...],
  "min_cluster_size": 5,
  "min_samples": null,
  "cluster_selection_epsilon": 0.45
}
```

| field | Type | Default | Description |
|------|------|--------|------|
| `vectors` | `float[][]` | Required | Message and seed vectors in caller order |
| `min_cluster_size` | `int` | `5` | Minimum cluster size, minimum 2 |
| `min_samples` | `int \| null` | `null` | Noise sensitivity. Defaults to min_cluster_size when null. |
| `cluster_selection_epsilon` | `float` | `0.0` | Merge subclusters closer than epsilon. Zero disables merging. |

**Response:**
```json
{
  "labels": [0, 0, 1, -1, 1],
  "n_clusters": 2,
  "n_noise": 1
}
```

| field | Description |
|------|------|
| `labels` | One label per input vector, in order. `-1` means noise and `>= 0` identifies a cluster. |
| `n_clusters` | Number of clusters found (no noise)) |
| `n_noise` | Noise Point Number |

### GET /health

Health check.

```json
{"status": "ok", "service": "cluster-service"}
```

## Notes

- Track message and seed indices separately. Append seed vectors at the end for convenience.
- If the input contains fewer than `min_cluster_size` vectors, all labels are `-1` and clustering is skipped.
- `metric` Use European distance; bge-m3 output vector has been unified L2, Euro distance and cosine distance at a single rate
- `cluster_selection_epsilon` Conversion relationship with cosine similarity: `epsilon = sqrt(2 * (1 - cos_sim))`
  - cos_sim = 0.90 → epsilon ≈ 0.45 (recommended starting value for strong similarity)
  - cos_sim=0.85 → epsilon≈0.55
  - cos_sim=0.95 → epsilon≈0.32
  - The more loud the noise is, the less it's worth, but after the congress, the different topic messages are combined into a cluster.
