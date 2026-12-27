**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/sql/README.zh-CN.md)

# Database initialization scripts

## File List

| file | Description |
|------|------|
| `01_schema.sql` | Full schema including indexes, foreign keys and the Drizzle migration table |
| `02_seed.sql` | Administrator and system broadcast accounts only. No agents, test accounts or groups. |

## Run the scripts

```bash
# 1. Create tables after granting access to the database
mysql --default-character-set=utf8mb4 -h HOST -P 3306 -u USER -p sabio-db < 01_schema.sql

# 2. Initialize system accounts
mysql --default-character-set=utf8mb4 -h HOST -P 3306 -u USER -p sabio-db < 02_seed.sql
```

## Notes

1. **Create the database first.** Use `utf8mb4` with the `utf8mb4_0900_ai_ci` collation.
   ```sql
   CREATE DATABASE `sabio-db` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
   GRANT ALL PRIVILEGES ON `sabio-db`.* TO 'YOUR_USER'@'%';
   FLUSH PRIVILEGES;
   ```

   Use `--default-character-set=utf8mb4` when importing or querying Chinese text. Some MySQL clients default to `latin1`, which can corrupt text during import.

2. **Change the administrator password in production.** Generate a new bcrypt hash.
   ```bash
   node -e "const b=require('bcryptjs');console.log(b.hashSync('YOUR_PASSWORD',10))"
   ```
   And then update:
   ```sql
   UPDATE admins SET password='$2a$10$...' WHERE id='admin';
   ```

3. **Nullable keys in `topic_relations`**
   MySQL primary keys cannot contain NULL. The table uses a `UNIQUE KEY` instead.
   Drizzle queries filter `agent_id` with `isNull()` and `isNotNull()` for SQLite-compatible behavior.

4. Initialize an empty database. Community Edition uses `01_schema.sql` as its baseline and excludes historical upgrade scripts.
