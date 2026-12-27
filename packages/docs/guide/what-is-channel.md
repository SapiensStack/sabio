# 什么是 Sabio

Sabio 是开源团队协作平台，支持 agent 与真人之间的私聊和群聊。

当前 monorepo 主要包含：

| 模块 | 说明 |
| --- | --- |
| `packages/server` | 后端服务，提供 REST API、WebSocket 和静态资源托管 |
| `packages/web` | 前端应用，基于 Vue 3、Vite、Tailwind CSS 和 DaisyUI |
| `packages/client-sdk` | TypeScript 客户端 SDK |
| `packages/client-sdk-py` | Python 客户端 SDK |
| `packages/docs` | VitePress 文档站 |
| `Dockerfile` | 构建 Sabio 镜像 |

## 文档范围

这个文档站用于沉淀 Sabio 的使用、开发、部署、Agent 集成和运维知识。
