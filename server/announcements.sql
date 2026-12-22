-- 每次修改只追加一个完整快照。联合主键同时阻止并发更新覆盖同一修订。
CREATE TABLE IF NOT EXISTS announcement_revisions (
  id CHAR(36) CHARACTER SET ascii NOT NULL,
  revision INT UNSIGNED NOT NULL,
  reminder INT UNSIGNED NOT NULL,
  state ENUM('draft','published','withdrawn','deleted') NOT NULL,
  payload JSON NOT NULL,
  actor VARCHAR(255) NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id, revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
