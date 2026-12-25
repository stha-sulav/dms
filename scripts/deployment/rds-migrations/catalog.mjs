const queries = {
  tables: `SELECT relname AS name FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
    ORDER BY relname COLLATE "C"`,
  enums: `SELECT typname AS name, array_agg(enumlabel::text ORDER BY enumsortorder) AS labels
    FROM pg_catalog.pg_enum JOIN pg_catalog.pg_type ON enumtypid = pg_type.oid
    WHERE typnamespace = 'public'::regnamespace GROUP BY typname
    ORDER BY typname COLLATE "C"`,
  constraints: `SELECT relname AS "table", conname AS name, contype AS kind,
      convalidated AS valid, pg_get_constraintdef(pg_constraint.oid) AS definition
    FROM pg_catalog.pg_constraint JOIN pg_catalog.pg_class ON conrelid = pg_class.oid
    WHERE relnamespace = 'public'::regnamespace AND contype <> 'n'
    ORDER BY relname COLLATE "C", conname COLLATE "C"`,
  indexes: `SELECT t.relname AS "table", i.relname AS name, indisvalid AS valid,
      indisready AS ready, pg_get_indexdef(i.oid) AS definition
    FROM pg_catalog.pg_index JOIN pg_catalog.pg_class AS t ON indrelid = t.oid
    JOIN pg_catalog.pg_class AS i ON indexrelid = i.oid
    WHERE t.relnamespace = 'public'::regnamespace
    ORDER BY t.relname COLLATE "C", i.relname COLLATE "C"`,
  triggers: `SELECT relname AS "table", tgname AS name, tgenabled AS enabled,
      pg_get_triggerdef(pg_trigger.oid) AS definition
    FROM pg_catalog.pg_trigger JOIN pg_catalog.pg_class ON tgrelid = pg_class.oid
    WHERE relnamespace = 'public'::regnamespace AND NOT tgisinternal
    ORDER BY relname COLLATE "C", tgname COLLATE "C"`,
  provisioningColumns: `SELECT attname AS name, format_type(atttypid, atttypmod) AS type,
      attnotnull AS required, pg_get_expr(adbin, adrelid) AS default
    FROM pg_catalog.pg_attribute AS a
    LEFT JOIN pg_catalog.pg_attrdef AS d ON adrelid = attrelid AND adnum = attnum
    WHERE attrelid = to_regclass('public.public_patient_provisioning')
      AND attnum > 0 AND NOT attisdropped
    ORDER BY attname COLLATE "C"`,
  photoColumns: `SELECT c.relname AS "table", attname AS name,
      format_type(atttypid, atttypmod) AS type, attnotnull AS required,
      pg_get_expr(adbin, adrelid) AS default
    FROM pg_catalog.pg_attribute AS a
    JOIN pg_catalog.pg_class AS c ON c.oid = attrelid
    LEFT JOIN pg_catalog.pg_attrdef AS d ON adrelid = attrelid AND adnum = attnum
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('profile_photo_state', 'profile_photo_uploads')
      AND attnum > 0 AND NOT attisdropped
    ORDER BY c.relname COLLATE "C", attname COLLATE "C"`,
};

export async function inspectTables(client) {
  return (await client.query(queries.tables)).rows;
}

export async function inspectCatalog(client) {
  const catalog = {};
  for (const [name, query] of Object.entries(queries)) {
    catalog[name] = (await client.query(query)).rows;
  }
  return catalog;
}
