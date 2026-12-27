-- ============================================================
-- Sabio MySQL 数据库建表脚本
-- 说明：
--   - 整数时间戳统一用 BIGINT（Unix 毫秒）
--   - SQLite 的 unixepoch() 对应 MySQL 的 UNIX_TIMESTAMP()
--   - SQLite 的 REAL 对应 MySQL 的 DOUBLE
--   - 字符集统一 utf8mb4，排序规则 utf8mb4_0900_ai_ci
-- ============================================================

-- 确保数据库使用 utf8mb4
-- CREATE DATABASE IF NOT EXISTS `sabio-db` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE `sabio-db`;

-- ── users ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `users` (
  `id`          VARCHAR(64)  NOT NULL,
  `name`        VARCHAR(128) NOT NULL,
  `avatar`      VARCHAR(512) DEFAULT NULL,
  `kind`        ENUM('agent', 'person', 'system') NOT NULL,
  `api_token`       VARCHAR(128) DEFAULT NULL,
  `template_id`     VARCHAR(64)  DEFAULT NULL  COMMENT '绑定的 Agent 模版 ID，NULL=未绑定',
  `runtime`         VARCHAR(32)  DEFAULT NULL  COMMENT 'agent 运行时标识，由服务端运行时注册表定义，NULL=非 agent 账号',
  `runtime_version` VARCHAR(64)  DEFAULT NULL  COMMENT 'agent 运行时版本，首次连接时写入，后续连接比对',
  `launch_mode`     VARCHAR(16)  NOT NULL DEFAULT 'container' COMMENT 'agent 启动模式：container / native',
  `visibility_mode` VARCHAR(16)  NOT NULL DEFAULT 'default' COMMENT 'agent 可见性模式：default=组织规则，company=同公司互见',
  `password`        VARCHAR(256) DEFAULT NULL,
  `lang`            VARCHAR(8)   NOT NULL DEFAULT 'zh'  COMMENT '语言偏好（en / zh），通过 runtime-config 接口下发给 agent 运行时',
  `created_at`      BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `deleted_at`      BIGINT       DEFAULT NULL  COMMENT '软删除时间戳（Unix 毫秒），NULL 表示未删除',
  `company_id`      VARCHAR(64)  DEFAULT NULL  COMMENT 'agent 所属公司，NULL=全局成员（对 person/system 无意义）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_api_token` (`api_token`),
  KEY `idx_users_company` (`company_id`),
  KEY `idx_users_active_created` (`deleted_at`, `created_at`),
  KEY `idx_users_kind_active_created` (`kind`, `deleted_at`, `created_at`),
  KEY `idx_users_company_active_created` (`company_id`, `deleted_at`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agent_leases ────────────────────────────────────────────
-- 临时 Agent 租约。是否为临时成员以本表 user_id 是否存在为唯一事实来源。

CREATE TABLE IF NOT EXISTS `agent_leases` (
  `lease_id`             VARCHAR(64)  NOT NULL,
  `user_id`              VARCHAR(64)  NOT NULL,
  `created_by_agent_id`  VARCHAR(64)  NOT NULL,
  `workflow_instance_id` VARCHAR(128) DEFAULT NULL,
  `purpose`              TEXT         DEFAULT NULL,
  `spec_json`            TEXT         DEFAULT NULL,
  `created_at`           BIGINT       NOT NULL,
  `ready_at`             BIGINT       DEFAULT NULL,
  `released_at`          BIGINT       DEFAULT NULL,
  `release_reason`       VARCHAR(64)  DEFAULT NULL,
  `error`                TEXT         DEFAULT NULL,
  PRIMARY KEY (`lease_id`),
  UNIQUE KEY `uq_agent_leases_user_id` (`user_id`),
  KEY `idx_agent_leases_workflow` (`workflow_instance_id`),
  KEY `idx_agent_leases_creator` (`created_by_agent_id`),
  KEY `idx_agent_leases_release` (`released_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── temporary_agent_groups ─────────────────────────────────
-- 临时 Agent 与沟通群的路由映射。是否为临时成员仍以 agent_leases.user_id 为准。

CREATE TABLE IF NOT EXISTS `temporary_agent_groups` (
  `id`                 VARCHAR(64)  NOT NULL,
  `temporary_agent_id` VARCHAR(64)  NOT NULL,
  `group_id`           VARCHAR(64)  NOT NULL,
  `parent_group_id`    VARCHAR(64)  NULL,
  `source_key`         VARCHAR(255) NOT NULL,
  `created_at`         BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_temporary_agent_groups_group` (`group_id`),
  UNIQUE KEY `uq_temporary_agent_groups_source_agent` (`source_key`, `temporary_agent_id`),
  KEY `idx_temporary_agent_groups_agent` (`temporary_agent_id`),
  KEY `idx_temporary_agent_groups_parent` (`parent_group_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── admins ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `admins` (
  `id`         VARCHAR(64)  NOT NULL,
  `name`       VARCHAR(128) NOT NULL,
  `password`   VARCHAR(256) NOT NULL,
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── groups ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `groups` (
  `member_version` VARCHAR(64) DEFAULT NULL,
  `id`         VARCHAR(64)  NOT NULL,
  `name`       VARCHAR(128) NOT NULL,
  `created_by` VARCHAR(64)  DEFAULT NULL  COMMENT '群组创建人 user_id',
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `deleted_at` BIGINT       DEFAULT NULL  COMMENT '软删除时间戳（Unix 毫秒），NULL 表示未删除',
  PRIMARY KEY (`id`),
  KEY `idx_groups_active_created` (`deleted_at`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── group_members ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `group_members` (
  `group_id`  VARCHAR(64) NOT NULL,
  `user_id`   VARCHAR(64) NOT NULL,
  `joined_at` BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`group_id`, `user_id`),
  CONSTRAINT `fk_gm_group` FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_gm_user`  FOREIGN KEY (`user_id`)  REFERENCES `users`(`id`)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── topics ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `topics` (
  `id`         VARCHAR(64)  NOT NULL,
  `title`      VARCHAR(512) NOT NULL,
  -- keywords 已迁移到 topic_summaries.keywords（客观/主观分层），topics 表不再存储
  `status`     ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  KEY `idx_topics_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── messages ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `messages` (
  `id`         VARCHAR(64)   NOT NULL,
  `kind`       ENUM('direct', 'group') NOT NULL,
  `from_id`    VARCHAR(64)   NOT NULL,
  `to_id`      VARCHAR(64)   NOT NULL,
  `content`    MEDIUMTEXT    NOT NULL,
  `created_at` BIGINT        NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `topic_id`            VARCHAR(64)   DEFAULT NULL,  -- 摘要引擎回写，NULL 表示尚未归属
  `topic_classified_at` BIGINT        DEFAULT NULL   COMMENT '全局引擎完成 topic 归属的时间戳（Unix 毫秒），NULL 表示尚未归属',
  `channel`             VARCHAR(32)   DEFAULT NULL             COMMENT '来源渠道标识，NULL=sabio 原生；feishu=飞书',
  `channel_msg_id`      VARCHAR(256)  DEFAULT NULL             COMMENT '渠道侧消息 ID，用于去重与回复定位；sabio 原生消息为 NULL',
  `channel_event_key`   CHAR(64)      DEFAULT NULL             COMMENT '外部渠道事件幂等键 SHA-256；流式分片按 Sabio message id 区分',
  PRIMARY KEY (`id`),
  KEY `idx_messages_created_at` (`created_at`),
  KEY `idx_messages_direct` (`kind`, `from_id`, `to_id`, `created_at`),
  KEY `idx_messages_direct_inbound` (`kind`, `to_id`, `from_id`, `created_at`),
  KEY `idx_messages_group`  (`kind`, `to_id`, `created_at`),
  KEY `idx_messages_topic`         (`topic_id`),
  KEY `idx_messages_classified_at`  (`topic_classified_at`),
  -- 一个渠道消息可承载多条 Sabio 流式分片，用普通索引支持回查。
  KEY `idx_messages_channel_msg` (`channel`, `channel_msg_id`),
  UNIQUE KEY `uq_messages_channel_event` (`channel_event_key`),
  CONSTRAINT `fk_msg_from`  FOREIGN KEY (`from_id`)  REFERENCES `users`(`id`),
  CONSTRAINT `fk_msg_topic` FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `message_mentions` (
  `message_id`        VARCHAR(64) NOT NULL,
  `group_id`          VARCHAR(64) NOT NULL,
  `mentioned_user_id` VARCHAR(64) NOT NULL,
  `from_user_id`      VARCHAR(64) NOT NULL,
  `created_at`        BIGINT      NOT NULL,
  PRIMARY KEY (`message_id`, `mentioned_user_id`),
  KEY `idx_message_mentions_user_group_time` (`mentioned_user_id`, `group_id`, `created_at`, `message_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── message_attachments ────────────────────────────────────
-- 保存 Agent 回复原始附件引用与上传后 URL 的映射。
-- message_id 为 NULL 表示附件已预上传、尚未绑定到最终消息。

CREATE TABLE IF NOT EXISTS `message_attachments` (
  `id`                VARCHAR(64)                    NOT NULL,
  `message_id`        VARCHAR(64)                    DEFAULT NULL,
  `uploader_id`       VARCHAR(64)                    NOT NULL,
  `conversation_kind` ENUM('direct', 'group')        NOT NULL,
  `conversation_to`   VARCHAR(64)                    NOT NULL,
  `source_ref`        TEXT                           NOT NULL,
  `storage_url`       TEXT                           NOT NULL,
  `storage_path`      TEXT                           NOT NULL,
  `file_name`         VARCHAR(512)                   NOT NULL,
  `file_kind`         ENUM('image', 'file')          NOT NULL,
  `mime_type`         VARCHAR(255)                   NOT NULL,
  `size`              BIGINT                         NOT NULL,
  `created_at`        BIGINT                         NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `bound_at`          BIGINT                         DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_message_attachments_message` (`message_id`),
  KEY `idx_message_attachments_pending` (`uploader_id`, `message_id`, `created_at`),
  CONSTRAINT `message_attachments_message_id_messages_id_fk`
    FOREIGN KEY (`message_id`) REFERENCES `messages` (`id`) ON DELETE CASCADE,
  CONSTRAINT `message_attachments_uploader_id_users_id_fk`
    FOREIGN KEY (`uploader_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── topic_participants ─────────────────────────────────────
-- 记录哪些 agent 参与过某 Topic，控制主观图可见性

CREATE TABLE IF NOT EXISTS `topic_participants` (
  `topic_id`   VARCHAR(64) NOT NULL,
  `agent_id`   VARCHAR(64) NOT NULL,
  `first_seen` BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`topic_id`, `agent_id`),
  KEY `idx_topic_participants_agent` (`agent_id`),
  CONSTRAINT `fk_tp_topic` FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tp_agent` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── topic_summaries ────────────────────────────────────────
-- agent_id = NULL  → 客观摘要（全局引擎维护）
-- agent_id = <id>  → agent 主观摘要
-- MySQL NULL 在 UNIQUE KEY 中每行独立（NULL != NULL），与 SQLite 行为一致
-- 但 MySQL 的 UNIQUE 约束对 NULL 有特殊处理：多个 NULL 不冲突
-- 因此 (topic_id, NULL) 可能插入多条，需在应用层用 UPSERT 保证唯一性

CREATE TABLE IF NOT EXISTS `topic_summaries` (
  `id`           VARCHAR(64) NOT NULL,
  `topic_id`     VARCHAR(64) NOT NULL,
  `agent_id`     VARCHAR(64) DEFAULT NULL,   -- NULL = 客观摘要
  `content`      MEDIUMTEXT  NOT NULL DEFAULT (''),
  `keywords`     JSON        DEFAULT NULL,   -- JSON string[]，agent_id=NULL 为客观关键词，具体 agent_id 为主观关键词
  `covers_until` BIGINT      DEFAULT NULL,
  `version`      INT         NOT NULL DEFAULT 1,
  `updated_at`   BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  -- MySQL UNIQUE 对 NULL 不计入唯一冲突，主观摘要（非 NULL agent_id）可用此约束
  UNIQUE KEY `uniq_topic_summaries_topic_agent` (`topic_id`, `agent_id`),
  KEY `idx_topic_summaries_agent_topic` (`agent_id`, `topic_id`),
  CONSTRAINT `fk_ts_topic` FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── topic_relations ────────────────────────────────────────
-- agent_id = NULL  → 客观关系图（全局引擎维护）
-- agent_id = <id>  → agent 主观关系图
-- 注意：MySQL PRIMARY KEY 不允许含 NULL 列，改用 UNIQUE KEY + 代理主键
--       或用一个固定占位符代替 NULL（此处用空字符串 '' 作为客观层标识）
-- ⚠️ 应用层约定：agent_id=NULL 存储为 NULL，查询时用 IS NULL / IS NOT NULL

CREATE TABLE IF NOT EXISTS `topic_relations` (
  `agent_id`       VARCHAR(64) DEFAULT NULL,  -- NULL = 客观关系图
  `from_topic_id`  VARCHAR(64) NOT NULL,
  `to_topic_id`    VARCHAR(64) NOT NULL,
  `relation`       ENUM('auto', 'manual') NOT NULL DEFAULT 'auto',
  `weight`         DOUBLE      NOT NULL,
  `co_occur_count` INT         NOT NULL DEFAULT 0,
  `last_updated`   BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `created_at`     BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  -- MySQL PRIMARY KEY 不接受 NULL，改用 UNIQUE KEY 保证唯一性
  UNIQUE KEY `uq_topic_relations` (`agent_id`, `from_topic_id`, `to_topic_id`),
  KEY `idx_topic_relations_agent`      (`agent_id`),
  KEY `idx_topic_relations_from`       (`agent_id`, `from_topic_id`),
  CONSTRAINT `fk_tr_from`  FOREIGN KEY (`from_topic_id`) REFERENCES `topics`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tr_to`    FOREIGN KEY (`to_topic_id`)   REFERENCES `topics`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── conversation_summary_progress ──────────────────────────
-- agent_id = '__system__' → 全局引擎进度
-- agent_id = <id>         → 各 agent 摘要引擎进度

CREATE TABLE IF NOT EXISTS `conversation_summary_progress` (
  `agent_id`        VARCHAR(64)  NOT NULL,   -- '__system__' 或具体 agent_id
  `conversation_id` VARCHAR(64)  NOT NULL,   -- 私聊时为对方 user_id，群聊时为 group_id
  `covers_until`    BIGINT       NOT NULL DEFAULT 0,
  PRIMARY KEY (`agent_id`, `conversation_id`),
  KEY `idx_csp_agent` (`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── broadcasts ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `broadcasts` (
  `id`         VARCHAR(64)  NOT NULL,
  `content`    TEXT         NOT NULL        COMMENT '原始广播内容（不含注入的 broadcast_id 标记）',
  `target`     VARCHAR(128) NOT NULL        COMMENT 'all_agents / group:<id> / user:<id>',
  `created_at` BIGINT       NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── broadcast_recipients ────────────────────────────────────

CREATE TABLE IF NOT EXISTS `broadcast_recipients` (
  `broadcast_id` VARCHAR(64) NOT NULL,
  `user_id`      VARCHAR(64) NOT NULL        COMMENT '收件人 agent id',
  `msg_id`       VARCHAR(64) DEFAULT NULL    COMMENT '广播消息的 messages.id；控制类广播（如重启）不持久化消息，此字段为 NULL',
  `reply_msg_id` VARCHAR(64) DEFAULT NULL    COMMENT 'agent 回执的 messages.id，回写',
  PRIMARY KEY (`broadcast_id`, `user_id`),
  KEY `idx_br_reply` (`reply_msg_id`),
  CONSTRAINT `fk_br_broadcast` FOREIGN KEY (`broadcast_id`) REFERENCES `broadcasts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── departments ─────────────────────────────────────────────

-- ── companies ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `companies` (
  `id`         VARCHAR(64)  NOT NULL,
  `name`       VARCHAR(128) NOT NULL,
  `owner_id`   VARCHAR(64)  NOT NULL   COMMENT '归属 person 的 user_id（软外键）',
  `is_default` TINYINT(1)   NOT NULL DEFAULT 0  COMMENT '是否为该 owner 的默认公司（1=是）',
  `source`     VARCHAR(32)  NOT NULL DEFAULT 'manual' COMMENT '数据来源：manual=手动创建',
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  KEY `idx_companies_owner` (`owner_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── departments ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `departments` (
  `id`                  VARCHAR(64)  NOT NULL,
  `name`                VARCHAR(128) NOT NULL,
  `parent_id`           VARCHAR(64)  DEFAULT NULL,
  `leader_id`           VARCHAR(64)  DEFAULT NULL,
  `leader_role_desc`    VARCHAR(512) DEFAULT NULL  COMMENT '负责人职能分工描述',
  `rules`               TEXT         DEFAULT NULL  COMMENT '部门级工作守则',
  `source`              VARCHAR(32)  NOT NULL DEFAULT 'manual' COMMENT '数据来源：manual=手动创建',
  `created_at`          BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `company_id`          VARCHAR(64)  NOT NULL       COMMENT '所属公司（软外键 → companies.id）',
  PRIMARY KEY (`id`),
  KEY `idx_departments_parent` (`parent_id`),
  KEY `idx_departments_leader` (`leader_id`),
  KEY `idx_departments_company` (`company_id`),
  CONSTRAINT `fk_dept_leader` FOREIGN KEY (`leader_id`) REFERENCES `users`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── department_members ────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `department_members` (
  `dept_id`    VARCHAR(64)  NOT NULL,
  `user_id`    VARCHAR(64)  NOT NULL,
  `role_desc`  VARCHAR(512) DEFAULT NULL  COMMENT '成员职能分工描述',
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`dept_id`, `user_id`),
  KEY `idx_dept_members_user` (`user_id`),
  CONSTRAINT `fk_dm_dept` FOREIGN KEY (`dept_id`) REFERENCES `departments`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_dm_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── session_read_status ─────────────────────────────────────
-- 记录每个用户在每个会话中的最后已读时间戳
-- user_id:      读消息的用户
-- kind:         'direct' | 'group'
-- peer_id:      私聊时为对方 user_id，群聊时为 group_id
-- last_read_at: 最后已读时间戳（Unix 毫秒），默认 0

CREATE TABLE IF NOT EXISTS `session_read_status` (
  `user_id`      VARCHAR(64)  NOT NULL,
  `kind`         ENUM('direct', 'group') NOT NULL,
  `peer_id`      VARCHAR(64)  NOT NULL,
  `last_read_at` BIGINT       NOT NULL DEFAULT 0,
  PRIMARY KEY (`user_id`, `kind`, `peer_id`),
  KEY `idx_srs_user` (`user_id`),
  KEY `idx_srs_peer` (`kind`, `peer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── user_configs ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `user_configs` (
  `user_id`    VARCHAR(64)  NOT NULL,
  `key`        VARCHAR(128) NOT NULL,
  `value`      MEDIUMTEXT   NOT NULL DEFAULT (''),
  `updated_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`user_id`, `key`),
  CONSTRAINT `fk_uc_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── system_configs ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `system_configs` (
  `key`        VARCHAR(128) NOT NULL,
  `value`      MEDIUMTEXT   NOT NULL DEFAULT (''),
  `updated_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agent_toolkits ────────────────────────────────────────────────────────
-- toolkit 元数据（运行时无关，跨运行时通用）

CREATE TABLE IF NOT EXISTS `agent_toolkits` (
  `id`          VARCHAR(64)  NOT NULL,
  `name`        VARCHAR(128) NOT NULL,
  `description` TEXT         DEFAULT NULL,
  `enabled`     INT          NOT NULL DEFAULT 1,
  `source`      ENUM('agno', 'mcp', 'custom') NOT NULL DEFAULT 'agno' COMMENT '工具来源',
  `created_at`  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_toolkits_name_source` (`name`, `source`)  -- 同名 toolkit 在不同来源下允许共存
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agent_toolkit_functions ────────────────────────────────────────────────
-- function 元数据（运行时无关，跨运行时通用）

CREATE TABLE IF NOT EXISTS `agent_toolkit_functions` (
  `id`          VARCHAR(64)  NOT NULL,
  `toolkit_id`  VARCHAR(64)  NOT NULL  COMMENT '软外键 → agent_toolkits.id',
  `name`        VARCHAR(128) NOT NULL,
  `description` TEXT         DEFAULT NULL,
  `enabled`     INT          NOT NULL DEFAULT 1,
  `created_at`  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_toolkit_functions_toolkit_name` (`toolkit_id`, `name`),
  KEY `idx_atf_toolkit` (`toolkit_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agno_agent_tool_reports ────────────────────────────────────────────────
-- agno 运行时专属上报记录
-- function_id = '' 表示 toolkit 级上报（规避 MySQL UNIQUE KEY 对 NULL 去重失效）

CREATE TABLE IF NOT EXISTS `agno_agent_tool_reports` (
  `id`           VARCHAR(64)  NOT NULL,
  `toolkit_id`   VARCHAR(64)  NOT NULL  COMMENT '软外键 → agent_toolkits.id',
  `function_id`  VARCHAR(64)  NOT NULL DEFAULT ''  COMMENT '软外键 → agent_toolkit_functions.id；空字符串表示 toolkit 级上报',
  `module`       VARCHAR(128) NOT NULL              COMMENT 'agno 模块名，如 duckduckgo，反射加载专用',
  `image_name`   VARCHAR(256) NOT NULL              COMMENT '镜像名（不含 registry、不含 tag），如 agno-agent',
  `image_tag`    VARCHAR(128) NOT NULL              COMMENT '镜像 tag，如 v1.2.0',
  `agno_version` VARCHAR(64)  NOT NULL              COMMENT 'agno 版本，如 2.6.5',
  `missing_deps` JSON         DEFAULT NULL           COMMENT '缺失的依赖包名列表（JSON string[]），NULL 表示正常加载',
  `constructor_params` JSON DEFAULT NULL COMMENT 'Toolkit 构造函数参数元数据（JSON，结构：[{name, type, options, default, required, description}]）',
  `reported_at`  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agno_tool_reports` (`toolkit_id`, `function_id`, `image_name`, `image_tag`, `agno_version`),
  KEY `idx_agno_tr_toolkit`  (`toolkit_id`),
  KEY `idx_agno_tr_function` (`function_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── mcp_servers ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `mcp_servers` (
  `id`            VARCHAR(64)  NOT NULL,
  `version`       VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '版本号',
  `description`   TEXT         DEFAULT NULL,
  `transport`     ENUM('stdio', 'sse', 'streamable-http') NOT NULL,
  `command`       VARCHAR(512) NOT NULL DEFAULT '' COMMENT 'stdio 模式启动命令',
  `url`           VARCHAR(512) NOT NULL DEFAULT '' COMMENT 'HTTP 模式 Server URL',
  `env_vars`      JSON         DEFAULT NULL  COMMENT '环境变量 [{key,value,secret,dynamic}]',
  `extra_action`  JSON         DEFAULT NULL  COMMENT '参数配置表单额外操作 {label,method,url}',
  `scan_state`    JSON         DEFAULT NULL  COMMENT '最近一次 MCP 扫描状态：{status,error_message,error_detail,started_at,finished_at}',
  `enabled`       INT          NOT NULL DEFAULT 1,
  `created_at`    BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at`    BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mcp_servers_connection` (`transport`, `url`(191), `command`(191), `version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── mcp_tool_reports ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `mcp_tool_reports` (
  `id`          VARCHAR(64) NOT NULL,
  `toolkit_id`  VARCHAR(64) NOT NULL  COMMENT '软外键 → agent_toolkits.id',
  `function_id` VARCHAR(64) NOT NULL DEFAULT ''  COMMENT '软外键 → agent_toolkit_functions.id；空字符串表示 toolkit 级',
  `server_id`   VARCHAR(64) NOT NULL  COMMENT '软外键 → mcp_servers.id',
  `reported_at` BIGINT      NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mcp_tool_reports` (`toolkit_id`, `function_id`, `server_id`),
  KEY `idx_mcp_tr_toolkit`  (`toolkit_id`),
  KEY `idx_mcp_tr_function` (`function_id`),
  KEY `idx_mcp_tr_server`   (`server_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agent_templates ─────────────────────────────────────────────────────────
-- Agent 模版：人设 + 工具包 + skill（TODO）的预设集合

CREATE TABLE IF NOT EXISTS `agent_templates` (
  `id`          VARCHAR(64)   NOT NULL,
  `name`        VARCHAR(128)  NOT NULL,
  `description` TEXT          DEFAULT NULL,
  `persona`     TEXT          DEFAULT NULL  COMMENT '留空=不覆盖人设，继承系统默认',
  `toolkits`    JSON          DEFAULT NULL  COMMENT '选用的工具包 ID 列表（string[]）',
  `toolkit_configs` JSON      DEFAULT NULL  COMMENT '模板级工具参数默认值，结构为 toolkit_id -> param_name -> value',
  `skills`      JSON          DEFAULT NULL  COMMENT 'TODO: skill market，暂存空数组',
  `is_default`  TINYINT(1)    DEFAULT NULL  COMMENT '是否为全局默认 Agent 模版；1=默认，NULL=非默认',
  `created_by`  VARCHAR(64)   DEFAULT NULL  COMMENT '创建人 user_id；NULL = admin 创建',
  `created_at`  BIGINT        NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at`  BIGINT        NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_templates_name` (`name`),
  UNIQUE KEY `uq_agent_templates_default` (`is_default`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── agent_skills ─────────────────────────────────────────────────────────────
-- 技能市场：从 Claude Code skill 规范压缩包上传的技能

CREATE TABLE IF NOT EXISTS `agent_skills` (
  `id`           VARCHAR(64)  NOT NULL,
  `name`         VARCHAR(128) NOT NULL              COMMENT '从 skill.md 解析出的技能名称',
  `description`  TEXT         DEFAULT NULL          COMMENT '从 skill.md 解析出的描述',
  `source`       VARCHAR(32)  NOT NULL DEFAULT 'upload' COMMENT 'upload | builtin',
  `source_version`    VARCHAR(64)  DEFAULT NULL     COMMENT '来源版本，如内建技能 VERSION',
  `source_checksum`   VARCHAR(128) DEFAULT NULL     COMMENT '来源内容 checksum',
  `source_detail_url` VARCHAR(512) DEFAULT NULL     COMMENT '外部来源详情 URL',
  `dependencies` JSON DEFAULT NULL COMMENT '依赖的其它技能 ID 列表',
  `enabled`      INT          NOT NULL DEFAULT 1    COMMENT '1=启用, 0=禁用',
  `storage_path` VARCHAR(512) NOT NULL              COMMENT '在 skills 目录下的相对路径',
  `created_at`   BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at`   BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_skills_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── channel_bindings ──────────────────────────────────────
-- 渠道身份绑定表：记录 sabio 实体（agent / person / group）与外部渠道实体的映射关系
-- channel:     渠道标识，如 'feishu'
-- owner_type:  sabio 实体类型：agent / person / group
-- owner_id:    sabio 侧实体 ID（users.id 或 groups.id）
-- external_id: 渠道侧核心 ID（person=unionId / group=chatId / agent=appId）
--              必须独立列，禁止仅存 JSON，飞书消息高频入站时每条均需此列索引
-- bot_union_id: 飞书 Agent bot 的稳定 unionId，仅用于 bot mention 反查
-- config:      附属信息（JSON），存储不参与查询的字段，如加密凭证、名称等

CREATE TABLE IF NOT EXISTS `channel_bindings` (
  `id`          VARCHAR(64)  NOT NULL,
  `owner_type`  ENUM('agent','person','group') NOT NULL COMMENT 'sabio 实体类型',
  `owner_id`    VARCHAR(64)  NOT NULL            COMMENT 'sabio 侧 userId / groupId',
  `channel`     VARCHAR(32)  NOT NULL            COMMENT '渠道标识：feishu（未来可扩展）',
  `external_id` VARCHAR(256) NOT NULL            COMMENT '渠道侧核心 id：person=unionId / group=chatId / agent=appId',
  `bot_union_id` VARCHAR(256) DEFAULT NULL COMMENT '飞书 Agent bot 的稳定 unionId',
  `config`      JSON                             COMMENT '附属配置（不参与查询）：agent={appSecret,botName} / person={name} / group={name}',
  `created_at`  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at`  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  -- 每个 sabio 实体在同一渠道只能有一条绑定
  UNIQUE KEY `uq_channel_bindings_owner_channel` (`owner_type`, `owner_id`, `channel`),
  -- 每个渠道侧实体只能映射到一个 sabio 实体
  UNIQUE KEY `uq_channel_bindings_external` (`channel`, `owner_type`, `external_id`),
  -- 每个渠道侧 mention 实体只能映射到一个 sabio 实体
  UNIQUE KEY `uq_channel_bindings_bot_union` (`channel`, `owner_type`, `bot_union_id`),
  -- IdentityMapper「收」方向高频反查：渠道侧 external_id → sabio id
  -- 必须建立，飞书消息入站时每条均需此查询
  INDEX `idx_channel_bindings_reverse` (`channel`, `external_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='渠道绑定表：存储 sabio 成员/群 与各渠道（飞书等）的身份映射';

-- ── agent_restart_jobs ────────────────────────────────────────────────────────
-- 统一 Agent 重启任务表：Admin 配置变更后记录需要重启的 Agent 及执行状态。
-- 每个 Agent 同一时刻最多保留一条活动任务（active_agent_id 可空唯一索引）。

CREATE TABLE IF NOT EXISTS `agent_restart_jobs` (
  `id`              VARCHAR(64)  NOT NULL,
  `agent_id`        VARCHAR(64)  NOT NULL                 COMMENT '目标 Agent 的 user_id',
  `active_agent_id` VARCHAR(64)  DEFAULT NULL             COMMENT '活动任务关联的 Agent（终态置 NULL）',
  `restart_type`    VARCHAR(16)  NOT NULL                 COMMENT '重启类型：service / container',
  `reasons`         JSON         NOT NULL                 COMMENT '变更原因列表（JSON array）',
  `config_revision` BIGINT       NOT NULL                 COMMENT '配置修订时间戳（Unix 毫秒）',
  `status`          VARCHAR(16)  NOT NULL DEFAULT 'pending' COMMENT 'pending / waiting_busy / executing / succeeded / failed / cancelled / skipped',
  `attempts`        INT          NOT NULL DEFAULT 0       COMMENT '已尝试次数',
  `next_run_at`     BIGINT       NOT NULL                 COMMENT '下次执行时间（Unix 毫秒）',
  `last_error`      TEXT         DEFAULT NULL             COMMENT '最近一次失败的错误信息',
  `created_at`      BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at`      BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_restart_active_agent` (`active_agent_id`),
  KEY `idx_restart_status_next` (`status`, `next_run_at`),
  KEY `idx_restart_agent` (`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── onboarding_sessions ──────────────────────────────────────────────────────
-- Agent 交互式引导会话：追踪 OnBoarding 引导步骤进度和已收集配置。
-- 每个 agent 同一时刻最多一条活跃会话（通过业务逻辑保证）。

CREATE TABLE IF NOT EXISTS `onboarding_sessions` (
  `id`         VARCHAR(64)  NOT NULL,
  `agent_id`   VARCHAR(64)  NOT NULL              COMMENT '被引导的 Agent ID',
  `person_id`  VARCHAR(64)  DEFAULT NULL           COMMENT '执行引导的 Person ID（首次交互时写入）',
  `step`       VARCHAR(32)  NOT NULL               COMMENT '当前引导步骤：welcome / select_departments / set_role_desc / select_template / confirm',
  `state`      JSON         DEFAULT NULL           COMMENT '已收集的配置状态（departments / template）',
  `status`     VARCHAR(16)  NOT NULL DEFAULT 'pending'
                                                   COMMENT 'pending / active / completed / skipped',
  `created_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  `updated_at` BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
  PRIMARY KEY (`id`),
  KEY `idx_onboarding_agent`  (`agent_id`),
  KEY `idx_onboarding_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── drizzle 迁移记录表 ─────────────────────────────────────
-- drizzle-orm/mysql2/migrator 自动管理，手动建表以确保存在

CREATE TABLE IF NOT EXISTS `__drizzle_migrations` (
  `id`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `hash`       VARCHAR(64)  NOT NULL,
  `created_at` BIGINT       DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
