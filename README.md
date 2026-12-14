# Mitchi workflows for n8n and Make

Import these templates to check a Mitchi workspace connection or save and validate a single unpublished Bluesky draft after reviewing its caption and destination. The built-in HTTP modules use the [Mitchi REST API](https://publisher.mitchi.app/v1/docs).

| Workflow | n8n | Make | REST key permissions |
| --- | --- | --- | --- |
| Workspace check | [Import workflow](n8n/workspace-check.json) | [Import blueprint](make/workspace-check.blueprint.json) | Read workspace (`workspace:read`) |
| Approved Bluesky draft | [Import workflow](n8n/approved-draft.json) | [Import blueprint](make/approved-draft.blueprint.json) | Read workspace and Manage drafts (`posts:write`) |

## Connect and run a workspace check

Create a **REST API** key in the intended Mitchi workspace under **API & MCP**. Each key selects its own workspace. Use separate keys for the connection check and draft workflow. [API & MCP](https://web.mitchi.app/account/connections)

### n8n

1. In the workflow editor, open the menu and choose **Import from File**. Select a JSON file from the table.
2. In each **HTTP Request** node, select its **Bearer Auth** credential. Create it with the REST key as the bearer token.
3. Leave the workflow unpublished and choose **Execute workflow**. For the workspace check, **Channel Sample** shows up to ten channels and whether more are available.

[n8n import](https://docs.n8n.io/workflows/export-import/) · [HTTP Request credentials](https://docs.n8n.io/integrations/builtin/credentials/httprequest/)

### Make

1. Create a new scenario and use the editor menu to **Import blueprint**. Choose a blueprint from the table.
2. In the first **HTTP v4 → Make a request** module, create an **API key** keychain entry. Choose **Header**, name it `Authorization`, and enter `Bearer ` followed by the REST key in the key value. Select that keychain entry in each HTTP module in the scenario.
3. Leave scheduling off and use **Run once**. For the workspace check, inspect **Read Channels → Data** for the first ten channels.

[Make blueprint import](https://help.make.com/blueprints) · [HTTP v4 keychains](https://apps.make.com/http)

## Approve an unpublished draft

1. Select a connected Bluesky channel with text posting available. Use a workspace-approved caption.
2. In **Approve Draft Input**, set `channelId`, `caption` and an `operationId` unique to this intended draft. Use 16–112 letters, digits, hyphens or underscores. Save the input and operation ID together so you can replay the same operation after an uncertain result.
3. After reviewing the exact caption and destination, set `approved` to the boolean `true` in n8n or the text `yes` in Make. Run the full workflow manually. The default approval is off.
4. Read **Draft Validation Summary** for the post ID, revision and validation result. Open the saved draft in Mitchi to resolve issues or continue the workspace’s review process. Set approval back to off before editing for a different draft.

The workflow checks the connected destination and its text capability before the write. It saves an unpublished draft, then validates the revision in the returned receipt. Validation issues leave the draft available in Mitchi. The draft template uses workspace-read and draft-management permissions.

If the request fails or the result is uncertain, review the workspace and reuse the original operation ID with unchanged inputs. The create and validate requests use separate derived keys. An exact replay returns the original receipt. If the content changed intentionally, review the new content and use a new operation ID for a new draft. A conflict under the original ID indicates that the request has changed.

## Limit execution data

Keep keys in platform credentials. Avoid putting REST keys, workspace data or pinned outputs in shared exports. The n8n templates disable saved execution payloads and the Make blueprints set **Keep data confidential**. Verify those settings after import. Inspect successful output during a controlled manual run. The raw validation step can contain a short-lived token. Use the final summary when sharing validation results. [n8n workflow settings](https://docs.n8n.io/workflows/settings/) · [Make scenario settings](https://help.make.com/scenario-settings)

## Verify offline

Run `node --test tests/*.test.mjs` with Node.js 22+. The tests inspect all exported files, execute the n8n Code nodes with synthetic inputs, and verify Make’s filter, request and mapping structure. Import configuration and authenticated execution in a workspace require your n8n or Make account.

For private vulnerability reporting, see [SECURITY.md](SECURITY.md).
