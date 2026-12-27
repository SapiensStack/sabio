**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/qdrant/README.zh-CN.md)

# Initialize Qdrant

Sabio uses Qdrant vectors for global and agent-specific topic summaries to calculate relationship weights between topics.

## Initialise Script

### `init-collection.mjs`

This script needs to be started when the new environment (development/production) is first deployed.

Start Qdrant and verify connectivity before running the script.

---

## Usage

### 1. Initialization of a new environment

```bash
# Run from directory packages/server
node qdrant/init-collection.mjs

# Or specify Qdrant address
node qdrant/init-collection.mjs --url http://10.0.0.1:6333
```

Without `--url`, the script reads `ENGINE_VECTOR_DB_URL` from `.env.prod` first and then `.env.dev`.

If the collection already exists, initialization exits without changing the data.

### 2. Force rebuild (deletes all data)

```bash
node qdrant/init-collection.mjs --force

# Specified address + Force reconstruction
node qdrant/init-collection.mjs --url http://10.0.0.1:6333 --force
```

**Warning** The `--force` option deletes and recreates the collection. All stored vectors will be lost.

After rebuilding, trigger a full summary run from Topic management to repopulate the collection.

---

## Collection Specifications

| Properties | Value |
|------|-----|
| Collection Name | `topic_vectors` |
| Vector Dimensions | 1024 (bge-m3 output dimension)) |
| Distance measure | Cosine (cosine similarity)) |
| Payload Index | `topic_id`, `agent_id` (keyword type) |

## Payload Structure

Payload of each vector point contains the following fields:

| field | Type | Description |
|------|------|------|
| `topic_id` | string | Topic ID belonging to |
| `agent_id` | string \| null | `null` = objective layer summary vector; specific value = subjective layer summary vector for this Agent |

## Common problems

**Q: When do we need to re-initiate?**

- New deployment environment (developer, production server) first launched
- New address is empty after switching Qdrant address

**Q: What happens when you change the embedding model?**

If the embedding dimension changes, update `VECTOR_SIZE`, rebuild with `--force` and run a full summary.

**How do I start Qdrant in Docker?**

```bash
docker run -d --name qdrant \
  -p 6333:6333 \
  -v $(pwd)/qdrant_data:/qdrant/storage \
  qdrant/qdrant
```
