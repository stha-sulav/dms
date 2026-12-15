import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle-provisioning",
  dbCredentials: { url },
  migrations: {
    schema: "drizzle",
    table: "__drizzle_provisioning_migrations",
  },
});
