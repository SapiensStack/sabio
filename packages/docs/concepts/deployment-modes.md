# Deployment modes

Deploy Sabio's web app, server, database and static documentation as platform components. Deploy Agno separately to run agents. Sabio manages each hosted agent's container lifecycle.

## Choose a backend

- **Docker** works well for local trials and single-host installations.
- **Kubernetes** supports cluster scheduling and centralized resource management.

Choose a pullable image and tag, supply environment variables and startup arguments, set CPU and memory limits and mount workspace, cache or data directories. Restart the container or pod after changing the image, environment, model key, mounts or resource limits.

See [Production deployment](/deploy/production) and [Create your first agent](/start/first-agent).
