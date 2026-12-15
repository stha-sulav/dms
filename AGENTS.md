<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Project Instructions

For local setup and the available npm scripts, read [README.md](README.md).

## Project guardrails

This policy applies only to an owner-designated isolated development copy.
It takes precedence over routine workflow instructions. It grants no permissions
in the protected repository. If isolation is uncertain, ask the owner before
using tools. The owner must exclude real secrets, personal data, Git metadata
and host credentials, restrict filesystem access to the copy and block outbound
network access for project commands. Instructions alone cannot enforce isolation.

- The staged guardrail template is documentation in this copy. No activation
  check is required here. Respect all active hooks and platform restrictions.
  If a hook blocks work, report it. Never alter hooks, permissions or policy.
- For the assigned task, read relevant local source, manifests, lockfiles,
  non-secret configuration and installed documentation. Create and edit scoped
  application source and tests. Run inspected local type checks, Biome checks,
  mocked tests and offline builds, including normal generated outputs.
  These operations need no repeated chat approval.
- Use synthetic values and fixtures only. Never read or change environment
  files, dump process variables, access secrets or log authentication data.
  Skip checks requiring live services or downloads and explain the blocker.
- Keep Git, GitHub and direct file deletion owner-only. Do not access paths
  outside the copy, including through links. No live AWS, database operations,
  migrations, external transfers, deployments or resource provisioning here.
  The owner handles those separately. Never delete database records or objects.
- Obtain specific approval before dependency or lockfile changes, schema changes,
  architecture or security design changes, delegation or work beyond scope.
  Approval cannot expand the isolation boundary. Delegates inherit these rules.

## 1. Communication Style

- Be concise, direct, and practical.
- Do not over-explain or provide unnecessary background.
- Use simple words and avoid unnecessary technical jargon.
- Break long explanations into short sections.
- Prefer bullet points, numbered steps, and tables.
- Do not use em dashes. Use commas or periods instead.
- Do not repeat information already provided.
- Explain technical decisions briefly and only when relevant.
- Do not use filler, unnecessary praise, or generic conclusions.
- Clearly state assumptions, limitations, and unresolved issues.

## 2. Project Background

### Project Name

Diabetes Management System (DMS)

### Academic Context

- Module: CT071-3-3-DDAC
- Module Name: Designing & Developing Cloud Applications
- Institution: Asia Pacific University (APU)
- Project Type: Group Project
- Selected Problem: Problem Background #2, Diabetes

### Problem Statement

People with diabetes face challenges managing blood glucose,
diet, physical activity, medication, and daily health routines.

Limited access to health education, inconsistent health tracking,
and poor communication with healthcare providers make diabetes
management more difficult.

### Project Objective

Develop a cloud-based web application that supports diabetes
management through health tracking, education, and personalized
support.

The application should be secure, responsive, accessible,
maintainable, scalable, and cost-effective.

The system supports diabetes management but must not replace
professional medical advice or provide automated diagnoses.

### Approved User Roles and Features

| Role         | Functionalities                                                                  |
| ------------ | -------------------------------------------------------------------------------- |
| Patient      | Glucose tracking, meal logging, exercise tracking, medication adherence          |
| Doctor       | Assigned patient monitoring, prescription management, medical feedback           |
| Nutritionist | Diet plan management, nutritional analysis, dietary recommendations              |
| Admin        | User management, healthcare provider assignments, educational content management |

- Each user has one role.
- Shared functionality includes authentication, profiles, role-based access,
  educational resources and notifications, within the approved design.
- Follow the approved workload matrix. Do not add caregiver or appointment
  modules based on earlier proposals without owner approval.
- Automated diagnosis and medication dosage recommendations are out of scope.

## 3. Assignment Requirements

### Task 1: Core Application Development

- Develop a functional frontend and backend.
- Build a responsive and interactive user interface.
- Integrate at least one AWS database service.
- Use Amazon RDS PostgreSQL as the primary database.
- Plan deployment using AWS Elastic Beanstalk, subject to owner confirmation and Learner Lab permissions.
- Prioritize functionality, usability, security, and reliability.

### Task 2: Cloud Integration and Monitoring

- Extend the existing Task 1 application.
- Refactor selected functionalities into independent microservices.
- Integrate serverless components using AWS Lambda and API Gateway.
- Integrate at least one of Amazon S3, SNS, or SQS.
- Monitor the application using CloudWatch and/or AWS X-Ray.
- Collect latency, error rate, and resource utilization metrics.
- Document architectural changes and performance results.

### Team Requirements

- Each member must own at least one distinct user role.
- Each member must implement at least two unique functionalities.
- Avoid overlapping responsibilities.
- Follow the approved workload matrix.
- Do not modify another member's feature unnecessarily.
- Keep individual contributions identifiable.

## 4. Technology Stack

### Application Stack

| Category               | Technology                                                     |
| ---------------------- | -------------------------------------------------------------- |
| Framework              | Next.js 16.5.1, App Router                                     |
| Frontend               | React 19                                                       |
| Language               | TypeScript                                                     |
| Styling                | Tailwind CSS 4                                                 |
| UI Components          | shadcn/ui + Base UI                                            |
| Icons                  | Lucide React                                                   |
| Forms                  | React Hook Form                                                |
| Validation             | Zod                                                            |
| Charts                 | Recharts                                                       |
| Date handling          | date-fns                                                       |
| Backend                | Next.js Route Handlers and server-side functionality           |
| Database               | Amazon RDS PostgreSQL                                          |
| ORM                    | Drizzle ORM, confirmed by owner                                |
| Database driver        | PostgreSQL (`pg`)                                              |
| Migration tool         | Drizzle Kit                                                    |
| Authentication         | Amazon Cognito + AWS SDK v3                                    |
| Authorization          | PostgreSQL roles, AWS JWT Verify, RBAC and record-level checks |
| Logging                | Pino                                                           |
| Linting and Formatting | Biome                                                          |
| Package Manager        | npm                                                            |
| Version Control        | Git and GitHub, owner operated only                            |
| Cloud Platform         | AWS Academy Learner Lab                                        |
| Deployment             | Elastic Beanstalk, subject to confirmation                     |
| Monitoring             | Amazon CloudWatch                                              |

### Decision Conflicts and Implementation Status

- Drizzle ORM is confirmed by the owner and supersedes the earlier ORM choice.
  Keep the improved v1.1 Drizzle design and Nutritionist role as the design baseline.
  Use Drizzle ORM with pg and Drizzle Kit for schema and migrations.
  Do not install or remove dependencies or execute migrations without
  specific owner approval.
- Elastic Beanstalk is the selected planning baseline from the detailed stack
  summary. An earlier cloud plan recommends EC2. Confirm deployment choice
  and Learner Lab permissions before provisioning or deployment.
- Versions above are planning references. Verify actual installed versions
  in package.json and package-lock.json.
- Owner reports Drizzle v1.1, seed and integrity work, Cognito pool and client
  setup and SDK installation. Inspect local source before relying on those
  reports. Live integration remains unverified.
- Use server-only AWS SDK v3 with a confidential Cognito app client.
  Task 1.10.5 covers patient registration only. Never accept a submitted role.
  Defer user synchronization to 1.10.8 after verified authentication.
  Map sub, email and name to users.cognito_sub, email and full_name.
  Assign PATIENT server-side for new public accounts. Preserve existing roles.

- Do not introduce Auth.js as a fallback without explicit owner approval.
- Do not introduce CloudFront or ElastiCache by default.

### Technology Rules

- Check package.json before assuming a package is installed.
- Use the project's installed dependency versions.
- Do not introduce alternative frameworks without approval.
- Do not install unnecessary dependencies.
- Do not change the database, authentication, or deployment
  strategy without approval.
- Use npm and maintain package-lock.json.
- Do not introduce ESLint or Prettier when Biome is sufficient.

## 5. Application Architecture

### Architecture Style

Use a feature-based modular monolith for Task 1.

Organize code by business functionality rather than grouping
all components, hooks, services, and types globally.

Keep feature boundaries clear so selected functionalities
can later be extracted into AWS microservices for Task 2.

Do not introduce microservices prematurely.

### Target Folder Structure

Create folders only when needed. Preserve the existing src/shared structure.

```text
public/
src/
  app/
    (public)/
    (auth)/
    (dashboard)/
      patient/
      doctor/
      nutritionist/
      admin/
    api/
    globals.css
    layout.tsx
    page.tsx
  features/
    auth/
    users/
    patients/
    care-assignments/
    glucose/
    meals/
    exercise/
    prescriptions/
    medications/
    diet-plans/
    medical-notes/
    education/
    notifications/
  shared/
    components/
      ui/
    hooks/
    lib/
    types/
    constants/
  db/
  server/
    auth/
    aws/
    config/
drizzle/                # Generated SQL migrations
drizzle.config.ts       # Drizzle Kit configuration
AGENTS.md
biome.json
components.json
next.config.ts
package.json
tsconfig.json
```

Feature names are a proposed folder mapping of the approved domain, not a
requirement to create every folder. Route groups do not enforce authorization.

### Directory Responsibilities

| Directory             | Responsibility                            |
| --------------------- | ----------------------------------------- |
| app/                  | Routes, layouts, pages, and API endpoints |
| features/             | Feature-specific code and business logic  |
| shared/               | Reusable, feature-independent code        |
| shared/components/ui/ | shadcn/ui primitives                      |
| shared/hooks/         | Reusable React hooks                      |
| shared/lib/           | General utility functions                 |
| shared/types/         | Types shared across features              |
| shared/constants/     | Application-wide constants                |
| server/               | Server-only infrastructure                |
| db/                   | Database connection and configuration     |
| server/auth/          | Authentication infrastructure             |
| server/aws/           | AWS clients and configuration             |
| server/config/        | Server environment configuration          |

### Feature Folder Pattern

Example:

```text
features/glucose/
  components/
    glucose-form.tsx
    glucose-chart.tsx
    glucose-history.tsx
  hooks/
    use-glucose.ts
  server/
    glucose.service.ts
    glucose.repository.ts
    glucose.actions.ts
  schemas/
    glucose.schema.ts
  types/
    glucose.types.ts
  utils/
    glucose.utils.ts
  constants/
    glucose.constants.ts
```

This is a reference structure, not a mandatory template.

- Do not create empty folders or unnecessary abstraction layers.
- Small features may use a simpler structure.
- Keep related code within its feature.
- Add tests close to the code they cover.

### Dependency Rules

- app/ may import features/, shared/, and server/.
- features/ may import shared/.
- Feature server modules may import server/.
- shared/ must not import features/ or app/.
- server/ must not import UI components.
- Client components must not import server-only modules.
- Avoid direct dependencies between unrelated features.
- When cross-feature access is necessary, use a clear interface.
- Avoid circular dependencies.
- Do not create barrel files that mix client and server exports.

### Application Flow

UI or Route
-> Server Action or Route Handler
-> Feature Service
-> Feature Repository
-> Database or External Service

Use only the layers that provide meaningful value.

### Layer Responsibilities

- Components handle presentation and user interaction.
- Actions and route handlers handle requests, validation,
  authentication, and authorization.
- Services handle business rules.
- Repositories handle database queries.
- Schemas handle input validation.
- Types define data structures.
- Hooks handle reusable client-side state and behavior.

Do not place database queries or complex business logic
directly inside UI components.

## 6. Next.js Conventions

- Read the installed Next.js documentation before writing code.
- Use the App Router.
- Prefer Server Components by default.
- Use Client Components only when client-side behavior is needed.
- Keep "use client" boundaries small.
- Keep page.tsx and layout.tsx focused on routing and composition.
- Move feature-specific UI into features/.
- Use Server Actions for suitable internal mutations.
- Use Route Handlers for HTTP APIs and external integrations.
- Server Components should call server services directly when
  appropriate instead of calling their own internal HTTP APIs.
- Do not expose server secrets to client components.
- Verify caching and revalidation behavior against the installed
  Next.js documentation.
- Use loading.tsx, error.tsx, and not-found.tsx where appropriate.
- Avoid unnecessary client-side fetching and hydration.
- Do not use outdated Next.js conventions.

## 7. Coding Standards

### General

- Write simple, readable, maintainable code.
- Follow existing project patterns.
- Prefer the simplest solution that meets the requirements.
- Follow DRY, KISS, and YAGNI principles.
- Avoid premature optimization and overengineering.
- Keep functions focused on one responsibility.
- Use descriptive variable and function names.
- Avoid magic numbers and unexplained hardcoded values.
- Remove unused imports and dead code introduced by your changes only with
  approved file edits. Never delete files directly.
- Add comments only when they explain non-obvious decisions.
- Do not write comments that simply repeat the code.

### TypeScript

- Use TypeScript for application code.
- Respect the existing tsconfig.json configuration.
- Avoid any unless there is a justified reason.
- Do not suppress type errors to make builds pass.
- Define clear types for inputs, outputs, and domain data.
- Prefer type inference when the resulting type is clear.
- Validate external data at runtime.
- Do not use type assertions as a substitute for validation.

### Naming Conventions

| Item              | Convention         | Example           |
| ----------------- | ------------------ | ----------------- |
| Files             | kebab-case         | glucose-form.tsx  |
| Folders           | kebab-case         | health-records/   |
| Components        | PascalCase         | GlucoseForm       |
| Functions         | camelCase          | getGlucoseRecords |
| Variables         | camelCase          | glucoseRecords    |
| Hooks             | use + camelCase    | useGlucose        |
| Types             | PascalCase         | GlucoseRecord     |
| Constants         | UPPER_SNAKE_CASE   | MAX_PAGE_SIZE     |
| Boolean variables | Descriptive prefix | isLoading         |

Follow existing framework-generated file names.

### Imports

- Use configured path aliases when available.
- Prefer direct and clear imports.
- Avoid deeply nested relative imports.
- Do not modify path aliases without a valid reason.
- Let Biome manage import organization.

## 8. UI and UX Guidelines

- Reuse existing shadcn/ui components.
- Check shared/components/ui/ before creating new components.
- Keep shadcn/ui primitives feature-independent.
- Place business-specific components inside their features.
- Use existing design tokens and CSS variables.
- Avoid unnecessary custom CSS and inline styles.
- Maintain consistent colors, spacing, typography, and layouts.
- Build responsive layouts for mobile, tablet, and desktop.
- Use accessible labels and keyboard-friendly controls.
- Maintain readable text and sufficient color contrast.
- Do not rely on color alone to communicate health information.
- Provide clear loading, empty, error, and success states.
- Show useful validation messages.
- Prevent duplicate form submissions.
- Avoid unnecessary animations and visual clutter.
- Use consistent units and labels in health charts.

## 9. Backend and Database Rules

### Original Task 1 ERD v1.0 reference only

| Table                  | Purpose                            |
| ---------------------- | ---------------------------------- |
| `users`                | User accounts and roles            |
| `patient_profiles`     | Patient medical profiles           |
| `care_assignments`     | Patient-provider relationships     |
| `glucose_readings`     | Blood glucose tracking             |
| `meal_logs`            | Food and nutrition tracking        |
| `exercise_logs`        | Physical activity tracking         |
| `prescriptions`        | Medication prescriptions           |
| `medication_logs`      | Medication adherence               |
| `diet_plans`           | Personalized dietary plans         |
| `diet_plan_items`      | Individual dietary recommendations |
| `medical_notes`        | Healthcare provider feedback       |
| `educational_articles` | Diabetes education content         |
| `notifications`        | Alerts and reminders               |

- Original counts are historical. Verify current definitions in src/db before use.
- Use UUID primary keys, TIMESTAMPTZ timestamps and a 3NF target.
- Preserve approved foreign keys, unique constraints, validation rules,
  composite indexes and automatic timestamp triggers.
- One role per user and simple daily medication schedules are design assumptions.
- Cognito stores authentication credentials. Link application users to
  Cognito using the verified `sub` identifier, consistent with the full ERD.
- Verify JWTs server-side and enforce role and record-level authorization.
  Patient records are restricted to authorized users and care assignments.
- Use private RDS access and encrypted connections.
- Obtain the full approved ERD specification before schema implementation.
  Do not infer missing columns, enum values, cardinalities or constraints.
- `medical_documents`, `audit_logs` and `outbox_events` are future Task 2
  candidates, not approved Task 1 tables.

### General Backend Rules

- Keep database access on the server.
- Centralize database connection configuration.
- Use Drizzle schema definitions and a shared PostgreSQL connection pool
  under `src/db/`. Review generated SQL before approved migrations.
- Validate all incoming data.
- Never trust client-provided user IDs, roles, or permissions.
- Enforce authentication and authorization on the server.
- Verify resource ownership before reading or modifying records.
- Use consistent error handling.
- Use parameterized queries or safe database client methods.
- Avoid unnecessary database queries.
- Use pagination for potentially large datasets.
- Add indexes based on actual query patterns.
- Use transactions when related operations must succeed together.
- Do not modify database schemas without considering existing data.
- Agents must never run migrations that delete database records or objects.
  The owner handles destructive database operations manually.
- Do not introduce an ORM or validation library without checking
  existing dependencies and approved architecture.

## 10. Security and Health Data

- Treat health records as sensitive personal information.
- Use synthetic data for development and demonstrations.
- Never hardcode passwords, API keys, or AWS credentials.
- Store secrets in server-side environment variables.
- Never expose secrets through `NEXT_PUBLIC_` variables.
- Never commit .env files containing secrets.
- When a feature adds application environment variables, list their names
  with placeholder values in `.env.example` and document which are required.
- Apply least-privilege access to database and AWS resources.
- Protect against unauthorized access and common web attacks.
- Do not log passwords, tokens, or identifiable health records.
- Return safe error messages to users.
- Use secure authentication and session handling.
- Do not rely on hidden UI elements for access control.
- Do not claim regulatory compliance without verification.

### Health-Specific Rules

- Store blood glucose readings with explicit measurement units.
- Do not mix mg/dL and mmol/L without correct conversion.
- Handle timestamps and time zones consistently.
- Do not invent clinical thresholds or medical recommendations.
- Do not generate medication or insulin dosage instructions.
- Use approved, reliable sources for educational health content.
- Clearly distinguish user-entered records from medical advice.

## 11. AWS and Cloud Development

### Task 1 Cloud Architecture

| Service                 | Responsibility                                        |
| ----------------------- | ----------------------------------------------------- |
| Elastic Beanstalk       | Host Next.js, pending deployment confirmation         |
| RDS PostgreSQL          | Private primary relational database                   |
| Cognito                 | Authentication and identity management                |
| IAM                     | Least-privilege permissions using permitted lab roles |
| VPC and Security Groups | Network isolation and access control                  |
| CloudWatch              | Logs, application health and baseline metrics         |

- Provision RDS independently of the Elastic Beanstalk environment lifecycle.
- The owner verifies lab permissions, region, credentials and credits separately.
- Use provided LabRole and LabInstanceProfile where applicable and permitted.
- Avoid unnecessary NAT Gateway, caching and other paid resources.
- Capture actual baseline latency, errors and resource utilization for Task 2.

### Task 2 Planned Cloud Architecture

| Component        | Services and responsibility                               |
| ---------------- | --------------------------------------------------------- |
| Core application | Existing Next.js hosting, Cognito and RDS PostgreSQL      |
| Glucose service  | Lambda, API Gateway, DynamoDB for readings and statistics |
| Reminder service | Lambda, DynamoDB, EventBridge Scheduler, SNS              |
| Report service   | Lambda, API Gateway, SQS for asynchronous requests        |
| Report worker    | Lambda, SQS, private S3 for generated reports             |
| Monitoring       | CloudWatch logs and metrics                               |

- Task 2 is a planned hybrid microservices architecture, not current implementation.
- PostgreSQL remains the primary relational database; DynamoDB is reserved
  for approved service-owned data in Task 2.
- Proposed migration of glucose and reminder data requires owner approval
  and reconciliation with the approved ERD before implementation.
- Avoid duplicate authoritative records across databases.
- Do not introduce Task 2 infrastructure or dependencies prematurely.

### General Cloud Rules

- Keep AWS integration code separate from UI code.
- Use approved AWS services and existing configuration.
- Prefer IAM roles and temporary credentials where supported.
- Use least-privilege IAM policies.
- Design for reliability, scalability, and cost efficiency.
- Avoid unnecessary paid cloud resources.
- Do not provision or delete cloud resources without specific owner approval.
  Database deletion remains prohibited for agents.
- Do not deploy to production without approval.
- Keep cloud configuration reproducible and documented.
- Handle external service failures gracefully.
- Use structured logs without sensitive health information.

### Task 2 Microservices

- Extract features only when required by the approved design.
- Give each microservice a clear responsibility.
- Define explicit request and response contracts.
- Keep microservices independently deployable.
- Handle timeouts, retries, and duplicate events safely.
- Use asynchronous processing where it provides clear benefits.
- Monitor latency, failures, and resource utilization.
- Never fabricate performance results or monitoring evidence.

## 12. Agent Development Workflow

All steps below are subject to the project guardrails. No workflow step
constitutes permission to use a tool, run a command, delegate or edit a file.

### Before Implementation

- Read AGENTS.md and relevant nested instructions.
- Inspect the relevant files and existing implementation.
- Read package.json and relevant configuration files.
- Check the installed Next.js documentation.
- Use the Git status supplied by the owner when repository state is relevant.
- Identify reusable components and utilities.
- Understand the task before writing code.
- Check whether the requested functionality already exists.
- For complex tasks, create a short implementation plan.
- For simple tasks, keep planning brief. Follow the approval boundaries above.

### During Implementation

- Implement only what the user requested.
- Make the smallest complete and correct change.
- Follow existing architecture and conventions.
- Fix the root cause rather than hiding symptoms.
- Reuse existing code before creating new abstractions.
- Preserve unrelated functionality.
- Do not rewrite working code without a valid reason.
- Do not introduce unrelated refactoring.
- Do not leave incomplete implementations or fake functionality.
- Do not use mock data as a silent replacement for real integration.
- Make low-risk design decisions within the approved task, but never bypass
  the project guardrails or specific action approval.
- Ask for clarification only when a missing decision materially
  affects the implementation.

### Approval Required

Obtain explicit design approval for the following changes within scope.

- Changing the approved architecture or technology stack.
- Adding major dependencies.
- Changing authentication or authorization design.
- Making breaking API or database changes.
- Provisioning paid cloud resources.
- Deploying to production.

### After Implementation

Apply the development permissions above to each check.

- Review the changed files and any Git diff supplied by the owner.
- Run `npm run typecheck` for TypeScript changes and use Biome to check
  changed files. Next.js generates its route types and `next-env.d.ts`.
- Run relevant tests.
- Run the build when appropriate.
- Fix issues introduced by your changes.
- Do not hide failures or modify tests just to make them pass.
- Report checks that could not be completed.
- Do not claim functionality works unless it was verified.

## 13. Development Commands

Inspect package.json and script dependencies before running commands.
The commands below are references, not authorization to execute them.

Use existing project scripts whenever available.

| Purpose                   | Command           |
| ------------------------- | ----------------- |
| Install dependencies      | npm install       |
| Reproducible installation | npm ci            |
| Development server        | npm run dev       |
| Production build          | npm run build     |
| Production server         | npm run start     |
| Type checking             | npm run typecheck |
| Biome checking            | npm run lint      |

- Verify that the required scripts and local tools exist.
- Prefer checking changed files for small tasks.
- Avoid formatting unrelated files.
- Do not introduce a new test framework without approval.

## 14. Git and Collaboration

- Preserve existing user changes.
- Do not overwrite or revert another member's work.
- Keep changes focused on the current task.
- Use Conventional Commits when drafting commit messages for the owner.

Commit examples:

- feat(glucose): add blood glucose recording
- fix(auth): validate expired sessions
- refactor(medication): simplify medication service
- docs: update deployment instructions
- test(glucose): add input validation tests

## 15. Documentation

- Keep documentation accurate and concise.
- Update documentation when setup or behavior changes.
- Record important architecture decisions.
- Document required environment variables.
- Document AWS configuration and deployment steps.
- Preserve evidence needed for assignment evaluation.
- Acknowledge external sources where required.
- Never fabricate citations, screenshots, test results,
  cloud metrics, or individual contributions.

## 16. Final Response Format

After completing a coding task, provide a concise summary.

### Changes

- Summarize what was implemented.
- Mention important files or features changed.

### Verification

- State which checks and tests passed or failed.
- State what was not tested.

### Notes

- Mention assumptions, blockers, or important decisions.
- Include required user actions only when necessary.

Do not provide long explanations, unnecessary code dumps,
or unrelated suggestions.

Omit sections that are not relevant to the task.

## AWS Academy Learner Lab Constraints

All cloud development, integration testing and deployment
must use AWS Academy Learner Lab.

### Mandatory requirements

- Design all AWS integrations for Learner Lab compatibility.
- Do not assume unrestricted AWS administrator permissions.
- Do not depend on creating custom IAM users, roles or policies.
- Reuse existing LabRole and LabInstanceProfile where permitted.
- Verify AWS service and API permissions before relying on them.
- Never hardcode temporary AWS credentials.
- Do not require a separate personal AWS account.
- Consider lab session expiry, resource quotas and budget.
- Report permission restrictions before proposing alternatives.
- Do not weaken security to bypass lab restrictions.

### Authentication and authorization

- Amazon Cognito handles authentication.
- Cognito Groups are the authoritative application role source.
- Use verified access-token group claims for RBAC.
- Retain Cognito GetUser token acceptance checks.
- Target a five-minute access-token lifetime.
- Routine authorization must not depend on custom IAM policies.
- PostgreSQL handles application data, record ownership
  and patient-provider assignments.

### Deployment

- Amazon RDS PostgreSQL for database hosting.
- Elastic Beanstalk as the preferred compute service.
- Amazon EC2 as an approved alternative if required.
- Use existing permitted service roles.
- Verify actual Learner Lab permissions before deployment.

### Task 2 integration

Use permitted AWS services, including where available:

- AWS Lambda
- Amazon API Gateway
- Amazon S3
- Amazon SQS
- Amazon SNS
- Amazon CloudWatch

Do not assume every service or API operation is permitted.

Use synthetic patient data for all development,
testing and demonstrations.
