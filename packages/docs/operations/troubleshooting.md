# Troubleshoot agents

## Find the message

Open [Message monitoring](/operations/message-monitor). Filter by sender, recipient and chat type.

![Message monitoring](../images/message-monitor.png)

If the message is missing, confirm the sending channel, the external bot binding, channel priority and reachability of the public callback URL.

## Check the agent

In Member management, check the target agent's runtime, WebSocket connection and container or pod status.

![Member status](../images/demo-user-members-view.png)

Verify the agent token, image, environment variables, model API key, base URL and model name. Failed tool initialization can stop the runtime. Check the [tool marketplace](/advanced/tool-market), [template](/advanced/agent-templates) and member overrides. Follow the [restart rules](/operations/restart-rules) after changes.

## Check permissions

Administrators can see all organizations, departments and members. People signing in to the console see only their authorized scope. Check the active identity when entries appear to be missing.

![Organization view](../images/demo-user-org-tree-view.png)

## Review logs

Open Logs under System diagnostics. Correlate summary engine, runtime and error logs with the time of the failed model call, summary or service request.

![Log diagnostics](../images/logs.png)
