-- Custom SQL migration file, put your code below! --
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

--> statement-breakpoint

DO $$
DECLARE
    table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'users',
        'patient_profiles',
        'glucose_readings',
        'meal_logs',
        'exercise_logs',
        'prescriptions',
        'medication_logs',
        'diet_plans',
        'medical_notes',
        'educational_articles'
    ]
    LOOP
        EXECUTE format(
            'CREATE TRIGGER trg_updated_at
             BEFORE UPDATE ON %I
             FOR EACH ROW
             EXECUTE FUNCTION set_updated_at()',
            table_name
        );
    END LOOP;
END;
$$;