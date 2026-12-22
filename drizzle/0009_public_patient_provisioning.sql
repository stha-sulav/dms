-- Adopt the standalone 0003 table if present, preserving its completion records.
DO $$
DECLARE
  provisioning_table regclass := to_regclass('public.public_patient_provisioning');
  expected record;
BEGIN
  IF provisioning_table IS NULL THEN
    CREATE TABLE public.public_patient_provisioning (
      user_pool_id text NOT NULL,
      cognito_sub uuid NOT NULL,
      completed_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
      CONSTRAINT public_patient_provisioning_pkey PRIMARY KEY (user_pool_id, cognito_sub)
    );
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = provisioning_table AND relkind = 'r' AND relpersistence = 'p'
      AND NOT relispartition
  ) THEN
    RAISE EXCEPTION 'Incompatible public.public_patient_provisioning: expected a permanent, non-partitioned table';
  END IF;

  LOCK TABLE public.public_patient_provisioning IN ACCESS EXCLUSIVE MODE;

  FOR expected IN
    SELECT * FROM (VALUES
      ('user_pool_id', 'text'::regtype, NULL::text),
      ('cognito_sub', 'uuid'::regtype, NULL::text),
      ('completed_at', 'timestamptz'::regtype, 'now()')
    ) AS columns(column_name, column_type, default_expression)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS a
      LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = provisioning_table AND a.attname = expected.column_name
        AND a.attnum > 0 AND NOT a.attisdropped
        AND a.atttypid = expected.column_type AND a.atttypmod = -1
        AND a.attnotnull AND a.attidentity = '' AND a.attgenerated = ''
        AND pg_catalog.pg_get_expr(d.adbin, d.adrelid) IS NOT DISTINCT FROM expected.default_expression
    ) THEN
      RAISE EXCEPTION 'Incompatible public.public_patient_provisioning: invalid column %', expected.column_name
        USING DETAIL = format('Expected %s NOT NULL with %s.', expected.column_type,
          coalesce('default ' || expected.default_expression, 'no default'));
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = provisioning_table AND attnum > 0 AND NOT attisdropped
      AND attname NOT IN ('user_pool_id', 'cognito_sub', 'completed_at')
  ) THEN
    RAISE EXCEPTION 'Incompatible public.public_patient_provisioning: unexpected columns';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS c
    JOIN pg_catalog.pg_index AS i ON i.indexrelid = c.conindid
    WHERE c.conrelid = provisioning_table AND c.contype = 'p'
      AND c.convalidated AND NOT c.condeferrable AND i.indisvalid
      AND c.conkey = ARRAY[
        (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid = provisioning_table AND attname = 'user_pool_id'),
        (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid = provisioning_table AND attname = 'cognito_sub')
      ]
  ) THEN
    RAISE EXCEPTION 'Incompatible public.public_patient_provisioning: expected PRIMARY KEY (user_pool_id, cognito_sub) NOT DEFERRABLE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = provisioning_table AND (contype NOT IN ('n', 'p') OR NOT convalidated)
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_index
    WHERE indrelid = provisioning_table AND indisunique AND NOT indisprimary
  ) THEN
    RAISE EXCEPTION 'Incompatible public.public_patient_provisioning: unexpected constraints or unique indexes';
  END IF;
END;
$$;
