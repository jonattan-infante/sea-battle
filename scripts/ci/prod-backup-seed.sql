-- AC-236: la BD de prod de mentira del ensayo (job prod-backup-rehearsal de ci.yml y scripts/ci/test_prod_backup.py).
-- La tabla es la de la migración 1 (server/db/migrate.ts), con filas sintéticas sin datos de nadie: 1 v: 1, 1 v: 2,
-- 66 v: 3 sin stock y 132 v: 4 con stock (200 filas). El usuario sb_backup_ro solo puede leer player_progress, como el
-- que crea Jonattan en prod; schema_migrations existe y no la puede leer, así que el volcado solo toca la tabla pedida.
CREATE TABLE player_progress (
  user_id    text PRIMARY KEY,
  state      jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  revision   bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE schema_migrations (version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations (version) VALUES (1);

INSERT INTO player_progress (user_id, state, revision, updated_at) VALUES
  ('user_ensayo_v1', '{"v": 1, "gold": 120, "upgrades": {"cannon": 1}}', 3, '2026-01-02 03:04:05.678901+00'),
  ('user_ensayo_v2', '{"v": 2, "gold": 0, "xp": 10, "note": "comillas \" y barra \\ y salto\nde línea, ñ y á"}', 1, '2026-01-02 03:04:05+00');
INSERT INTO player_progress (user_id, state, revision, updated_at)
SELECT format('user_ensayo_%s', lpad(i::text, 3, '0')),
       CASE WHEN i % 3 = 0
         THEN jsonb_build_object('v', 3, 'gold', i * 7, 'xp', i * 11, 'ships', jsonb_build_array('sloop', 'frigate'))
         ELSE jsonb_build_object('v', 4, 'gold', i * 7, 'xp', i * 11, 'ships', jsonb_build_array('sloop'),
                                 'stock', jsonb_build_object('wind', i % 4, 'powder', 1, 'repair', 0, 'chain', 2))
       END,
       i, timestamptz '2026-11-01 00:00:00+00' + make_interval(secs => i * 37.5)
FROM generate_series(1, 198) AS i;

CREATE ROLE sb_backup_ro LOGIN PASSWORD 'ensayo-solo-lectura';
GRANT CONNECT ON DATABASE postgres TO sb_backup_ro;
GRANT USAGE ON SCHEMA public TO sb_backup_ro;
GRANT SELECT ON player_progress TO sb_backup_ro;
