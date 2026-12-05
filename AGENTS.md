# Agent Business Hub UI

- Use the reviewed Glasscn shadcn components in `src/components/glass` for new UI. Compose shared primitives before adding a custom control.
- Keep light and dark values in `src/styles/palettes.css`. Use the white and black workspace backgrounds, the supplied blue accents, and local fonts.
- Keep the viewport fixed. Floor navigation, rooms, Done, chat history, and the body of management dialogs scroll in their own containers.
- Keep the office and chat legible at narrow widths. Test keyboard navigation, focus, reduced motion, and both themes after UI changes.
- Review third-party registry source and dependencies before adding components. Use local assets and preserve the hub's same-origin Content Security Policy.
