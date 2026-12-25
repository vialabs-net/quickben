# @quickben/plugin-support

A support desk for [Quickben](https://quickben.vialabs.net). Your app says when a person is stuck. The plugin opens a case, shows it on a board, keeps the deadlines and sends the replies.

```sh
pnpm add @quickben/plugin-support
```

```ts
import { days, defineProcess, minutes, runSupport, support, watch } from "@quickben/plugin-support";

const orders = defineProcess({
  id: "orders",
  label: "Orders",
  steps: [{ id: "payment", label: "Payment" }],
  causes: [
    {
      code: "ORD-REJECTED",
      step: "payment",
      title: "The bank rejected the payment",
      firstResponseMinutes: 120,
      solutionMinutes: 1440,
      replies: [
        { name: "Pay again", subject: "Your order", text: "Hi {{name}},\n\nYou can pay again." },
      ],
    },
  ],
  detect: watch<Payment>({
    key: "payment",
    load: ({ since, open }) => findPayments({ since, orUsers: open }),
    owner: ({ userId }) => userId,
    at: ({ createdAt }) => createdAt,
    who: (ids) => findPeople(ids),
    signal: ({ id, status }) =>
      status === "rejected"
        ? { kind: "problem", cause: "ORD-REJECTED", evidence: id, summary: "Rejected" }
        : { kind: "done", summary: "Paid" },
  }),
});

support({ processes: [orders], brand: { name: "Acme" }, staff: () => findStaff() });

// In a job that runs every few minutes. It writes to nobody.
await runSupport(qb);
```

## What the plugin adds

| Addition              | Details                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `support-incidents`   | One open case for each process, cause and subject.                                                  |
| `support-causes`      | The catalog: title, deadlines, data the case needs, suggested replies, known solution.              |
| `support-events`      | The history of each case.                                                                           |
| `support-actions`     | Messages sent, and drafts of each person of support. Each request has a key and leaves once.        |
| `support-permissions` | What an automated agent may do in each process. Nothing uses them yet.                              |
| Endpoints             | `/support/*`, for the users `canUse` accepts. They are in the OpenAPI document.                     |
| Helpers               | `runSupport`, `createIncident`, `sendReply`, `mergeCauses`, `moveSubject`, `eraseSubject` and more. |

## Entry points

| Import                                | Contents                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| `@quickben/plugin-support`            | Plugin, processes, detectors, channels, helpers.                             |
| `@quickben/plugin-support/admin`      | `supportAdmin()` for the admin, and `SupportConsole` for a page of your app. |
| `@quickben/plugin-support/styles.css` | Styles of the screens. Import after `@quickben/admin/styles.css`.            |

The screens need `@quickben/admin`, `@dnd-kit/core` and the `@tiptap/*` peers. `@tiptap/extension-drag-handle` also needs `@tiptap/extension-collaboration` and `@tiptap/extension-node-range`.

Full guide: https://quickben.vialabs.net/plugins/support

## License

Apache-2.0
