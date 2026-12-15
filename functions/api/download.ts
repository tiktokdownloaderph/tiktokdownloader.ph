import { pagesHandlers, type ApiContext } from "../../lib/pages-api";

export const onRequest = (context: ApiContext) => pagesHandlers.download(context);
