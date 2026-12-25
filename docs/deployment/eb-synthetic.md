# Standalone Next.js on Elastic Beanstalk for synthetic testing

This page records the earlier synthetic startup experiment. Use the [standard release guide](eb-standard.md) for current builds and the academic demonstration.

**Live deployment decision is NO-GO.** Use this ZIP only in an owner-approved, isolated synthetic environment. Keep `Dms-app-env` on its protected recovery path.

## Why `FlipApplication` failed

`dms-release-89h7md-58ff3acd4329` registers `web.service` with `/etc/dms-aws-isolation/start-web`. The shell returns 127 on an instance without that file. The application ZIP intentionally omits deployment hooks. Its separately verified host payload installs the protected launcher, credential broker and proxy configuration through SSM. Replacement instances need that provisioning before the protected app can start. Working SSM connectivity makes owner recovery possible.

`next.config.ts` uses `output: "standalone"`. The Docker build already puts Next.js `server.js`, `.next` build output and static assets, `public`, traced production dependencies, Linux x64 Sharp and libvips, and the public RDS CA bundle at the correct ZIP paths. Elastic Beanstalk runs the root Procfile and uses the bundled `node_modules`. [AWS Procfile guide](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.build-proc.html) [AWS Node.js dependency guide](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/nodejs-platform-dependencies.html)

## Package the application

The archived `dms-synthetic-eb.zip` derives from the verified AL2023 x86-64 protected application ZIP. It adds the root Procfile, an application-local runtime preload and the Nginx header buffer settings.

```Procfile
web: node --import ./eb-synthetic.mjs server.js
```

## Credential gate

`DMS_SYNTHETIC_DEPLOYMENT=1` enables this bundle. The preload disables AWS SDK fallback to IMDS, shared configuration, container metadata and web identity. SDK calls requiring IAM credentials fail when the application has no explicit credentials. If synthetic AWS integration is separately approved, source a complete, short-lived, independently scoped session from the environment's approved server-side configuration. The required variables are `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`. Replace them before expiry through the authorized environment configuration and restart the app to load them. Verify the principal and exact allowed resources before testing. Leave those variables unset for startup and health testing.

Process settings constrain the standard SDK provider chain. Code running in the process can still access raw EC2 metadata and other host interfaces. IMDSv2 alone still exposes instance credentials to local processes. A dedicated, narrowly scoped Elastic Beanstalk instance profile is the simpler platform-level alternative if the lab already provides one that can be passed to the platform. It must support platform operations and restrict application access to the approved Cognito operations, photo prefix and report route. The existing LabRole is shared, and no dedicated profile or permission to use one is established. Disabling IMDS at instance launch could cut off credentials used by Beanstalk or SSM and requires separate lifecycle qualification. If the available host profile or platform features can reach non-synthetic resources, the standard candidate may be used locally only. [AWS IMDS credential settings](https://docs.aws.amazon.com/sdkref/latest/guide/feature-imds-credentials.html) [AWS instance profile requirements](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/iam-instanceprofile.html)

## Owner deployment and fresh-instance verification

1. After separate approval, use a fresh AL2023 x86-64 Elastic Beanstalk Node.js 26 environment that meets the credential gate. Keep the standard Nginx proxy. Leave the existing task flags and event mappings disabled. Verify the local ZIP digest before upload and use a distinct version label for the synthetic ZIP.
2. Set `DMS_SYNTHETIC_DEPLOYMENT=1` in Beanstalk and keep the configured `PORT` consistent with the proxy. The standalone server listens on `127.0.0.1`, defaults to the platform's port `5000` and honors an explicit port such as `8080`. Set the environment or target group's HTTP health check path to `/api/health` where applicable. Keep the Node port private. [AWS Node.js proxy and PORT](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/nodejs-platform-proxy.html)
3. Supply existing app settings through the approved server-side environment and secret configuration, using synthetic resources. The app uses the bundled RDS CA with `DATABASE_URL` set to `sslmode=verify-full` and no TLS or host override. Preserve Cognito settings, `AUTH_SESSION_SECRET` and approved API Gateway route settings. Before testing authenticated flows, require approved HTTPS termination and verify that the generated Nginx configuration delivers the trusted `X-Forwarded-Proto: https` and external host to Next.js. Restrict direct access to the target whenever it trusts the load balancer's headers. If this platform overwrites the scheme when proxying HTTP from the load balancer, limit testing to public pages and health until the owner qualifies a trusted HTTPS proxy path. The standalone sandbox ZIP uses standard Nginx and carries no instance certificate or HTTPS renewal service. [AWS reverse proxy configuration](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.proxy.html)
4. Inspect `web.service` on the new instance without displaying its environment. Confirm `FlipApplication` succeeds, the ExecStart uses the bundled preload and `server.js`, and there are no custom web or Nginx drop-ins. Confirm the expected loopback listener and verify HTTP `200` and `Cache-Control: no-store` through the Node port and the Nginx or load-balancer route. Confirm `HEAD` returns `200` and `POST` returns `405`. Review Beanstalk enhanced health and test static assets. Repeat on an approved replacement instance. `/api/health` is a liveness endpoint. Use separate approved synthetic smoke tests for Cognito, role boundaries, RDS TLS, and the signed report dry run.

## Rollback

Keep the currently approved protected application ZIP, its matching host archive and the owner SSM procedure. `npm run build:aws -- --protected` uses `scripts/deployment/Procfile.protected`. For an approved rollback or recovery, hold ingress, choose the protected version, and verify the protected host payload, credential isolation and HTTPS before reopening ingress. A blank replacement host requires protected provisioning. Keep the synthetic version out of live rollback history. [Protected host qualification and rollback procedure](aws-elastic-beanstalk.md)
