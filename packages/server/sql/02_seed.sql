-- ============================================================
-- Sabio MySQL 生产种子数据
-- 适用环境：生产
-- 说明：
--   - 仅初始化超管账号
--   - agent 账号、群组由运营人员按需创建
--   - INSERT IGNORE 保证幂等，重复执行不报错
-- ============================================================

-- ── 管理员账号 ──────────────────────────────────────────────
-- 默认密码：admin123
-- bcrypt hash（cost=10）
-- ⚠️ 生产环境必须修改密码！重新生成 hash：
--   node -e "const b=require('bcryptjs');console.log(b.hashSync('YOUR_PASSWORD',10))"
-- 然后：UPDATE admins SET password='$2a$10$...' WHERE id='admin';

INSERT IGNORE INTO `admins` (`id`, `name`, `password`, `created_at`) VALUES
  ('admin', '超管', '$2a$10$MfeyyUyUIsrESdqBpRq1u..gzY98lWCGAi7z58O71EaEoiyeVJpq2', UNIX_TIMESTAMP() * 1000);

-- ── 系统广播账号 ───────────────────────────────────────
-- 固定 ID 'system'，无密码无 token，不可登录
INSERT IGNORE INTO `users` (`id`, `name`, `kind`, `created_at`) VALUES
  ('system', '系统通知', 'system', UNIX_TIMESTAMP() * 1000);
