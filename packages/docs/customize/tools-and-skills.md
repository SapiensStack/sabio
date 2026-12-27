# Tools and skills

Tools are callable functions. Skills supply instructions for using capabilities and following procedures.

## Assign a template

Enable the required functions and skills in their marketplaces. Select them in an agent template and bind the template in Member management.

![Template assignment](../images/member-edit-basic.png)

Review the effective tools on the member. For example, check which functions the planning assistant `demo-plan` can use.

![Planning assistant tools](../images/member-edit-tools.png)

## Override parameters

Set shared defaults on the template. Override paths, endpoints, credentials and other runtime-specific values only for members that need different settings. Check that the image includes the required dependencies and protect sensitive values.

## Apply and verify

Restart the agent after changing a binding, function, parameter or skill. Restart its container or pod for image and environment changes. Run a small task that exercises the intended tool or skill and check runtime logs if it fails.
