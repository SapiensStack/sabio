# Restart rules

Restart the affected agent service after changing its runtime, persona, initial memory, tools, skills, template, department responsibilities or rules. Running agents load these settings at startup. Channel priority usually applies to subsequent messages immediately.

## Runtime settings

Agno reads the image address, static variables and injected variables at startup. Restart the container or pod after changing the image, startup arguments, mounts or environment. Changes to storage and workflow paths may require remounting volumes.

![Agno runtime configuration](../images/agno-runtime-config.png)

## Docker

Workspace settings apply only to Docker. New agents mount `{basePath}/{agentId} -> /workspace`. Restart existing containers to apply the new mount.

![Workspace configuration](../images/workspace-config.png)

## Kubernetes

Configure the namespace, ServiceAccount, image pull Secret, PVC, resource limits, scheduling, security context and batch operations on the Kubernetes runtime page. Sabio applies changes when recreating pods. Restart the affected pods to pick up new settings.

![Kubernetes settings](../images/k8s-runtime-config.png)

## Runtime version checks

Keep strict version checking enabled. Only exempt a runtime temporarily during a staged upgrade or while supporting older clients.

![Runtime version policy](../images/runtime-policy-config.png)
