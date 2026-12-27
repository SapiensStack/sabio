# Manage agent templates

Create a reusable set of defaults for agents performing the same role. Administrators can view and maintain all templates. People with console access can view templates. Ownership and server permissions determine whether they can edit them.

![Template management](../images/agent-templates.png)

| Tab | Settings |
| --- | --- |
| Basic information | Name, description and intended use |
| Persona | Role, behavior boundaries and communication style |
| Tools | Enabled functions from the tool marketplace |
| Tool parameters | Default values. The member page shows parameters supported by its runtime. |
| Skills | Enabled skills from the skill marketplace |

Members inherit the template's persona, tools and skills. Keep runtime type, image parameters, startup arguments, environment and resources in member or deployment settings. Set individual overrides, initial memory, company and visibility on the member.

::: warning Restart after changes
Restart affected agents after editing a template or member. Restart the container or pod after changes to image parameters or runtime variables.
:::
