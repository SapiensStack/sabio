[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/qdrant/README.md) · **简体中文**

# Qdrant 初始化工具

Sabio 使用 Qdrant 向量数据库存储 Topic 客观/主观摘要向量，用于计算 Topic 间关系权重。

## 初始化脚本

### `init-collection.mjs`

在新环境（开发/生产）首次部署时，需要运行此脚本初始化 Qdrant collection。

**前置条件：** Qdrant 服务已启动并可访问。

---

## 使用方式

### 1. 新环境初始化

```bash
# 从 packages/server 目录运行
node qdrant/init-collection.mjs

# 或指定 Qdrant 地址
node qdrant/init-collection.mjs --url http://10.0.0.1:6333
```

不传 `--url` 时，自动读取 `.env.prod`（优先）或 `.env.dev` 中的 `ENGINE_VECTOR_DB_URL`。

如果 collection 已存在，脚本会跳过初始化并退出（安全，不会误删数据）。

### 2. 强制重建（⚠️ 清空数据）

```bash
node qdrant/init-collection.mjs --force

# 指定地址 + 强制重建
node qdrant/init-collection.mjs --url http://10.0.0.1:6333 --force
```

`--force` 会删除已有 collection 并重新创建，**所有向量数据将丢失**，生产环境慎用。

重建后需要重新触发全量摘要引擎（管理后台 → Topic 管理 → 触发摘要），向量数据会自动写入。

---

## Collection 规格

| 属性 | 值 |
|------|-----|
| Collection 名称 | `topic_vectors` |
| 向量维度 | 1024（bge-m3 输出维度） |
| 距离度量 | Cosine（余弦相似度） |
| Payload 索引 | `topic_id`、`agent_id`（keyword 类型） |

## Payload 结构

每个向量点的 payload 包含以下字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `topic_id` | string | 归属的 Topic ID |
| `agent_id` | string \| null | `null` = 客观层摘要向量；具体值 = 该 Agent 的主观层摘要向量 |

## 常见问题

**Q：什么时候需要重新初始化？**

- 新部署环境（开发机、生产服务器）首次启动
- 切换 Qdrant 实例地址后，新实例为空

**Q：更换 embedding 模型（向量维度变化）后怎么办？**

需要 `--force` 重建 collection（修改 `VECTOR_SIZE` 常量），然后重跑全量摘要。

**Q：Qdrant 用 Docker 怎么启动？**

```bash
docker run -d --name qdrant \
  -p 6333:6333 \
  -v $(pwd)/qdrant_data:/qdrant/storage \
  qdrant/qdrant
```
