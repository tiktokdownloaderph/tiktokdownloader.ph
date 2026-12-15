import { apiError } from "../../lib/api-error";

export const onRequest = () => apiError("NOT_FOUND", "API endpoint not found.", 404);
