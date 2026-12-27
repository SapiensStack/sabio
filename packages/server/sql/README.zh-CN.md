[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/sql/README.md) · **简体中文**

# SQL 脚本说明

## 文件列表

| 文件 | 说明 |
|------|------|
| `01_schema.sql`    | 建表脚本（全量，含索引、外键、drizzle 迁移表） |
| `02_seed.sql`      | 初始化超管和系统广播账号，不预置 Agent、测试账号或群组 |

## 执行方式

```bash
# 1. 建表（需先建库并授权）
mysql --default-character-set=utf8mb4 -h HOST -P 3306 -u USER -p sabio-db < 01_schema.sql

# 2. 初始化基础账号
mysql --default-character-set=utf8mb4 -h HOST -P 3306 -u USER -p sabio-db < 02_seed.sql
```

## 注意事项

1. **先建库**：执行前确保数据库已创建，字符集 `utf8mb4`，排序规则 `utf8mb4_0900_ai_ci`：
   ```sql
   CREATE DATABASE `sabio-db` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
   GRANT ALL PRIVILEGES ON `sabio-db`.* TO 'YOUR_USER'@'%';
   FLUSH PRIVILEGES;
   ```

   通过 mysql CLI 导入或查询中文数据时必须加 `--default-character-set=utf8mb4`。否则某些镜像内 mysql 客户端会使用 `latin1` 作为 client/results 字符集，可能导致导入时中文已经写成乱码。

2. **管理员密码**：生产环境必须修改，重新生成 bcrypt hash：
   ```bash
   node -e "const b=require('bcryptjs');console.log(b.hashSync('YOUR_PASSWORD',10))"
   ```
   然后更新：
   ```sql
   UPDATE admins SET password='$2a$10$...' WHERE id='admin';
   ```

3. **`topic_relations` 的 NULL 主键问题**：
   MySQL PRIMARY KEY 不接受 NULL，表里改用 `UNIQUE KEY`。
   应用层 drizzle 查询时用 `isNull()` / `isNotNull()` 过滤 `agent_id`，行为与 SQLite 一致。

4. 社区版以 `01_schema.sql` 为初始基线，不包含历史版本升级脚本。请在空数据库中初始化。
