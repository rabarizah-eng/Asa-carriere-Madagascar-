import handler, { config } from "./messenger-webhook.js";

// Keep the legacy Meta callback URL while using the signed webhook handler.
// Verification fails closed until branch-specific Meta secrets are configured.
export { config };
export default handler;
