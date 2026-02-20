import { handleApiV1, type ApiV1AuthedContext, type ApiV1PublicContext } from './v1Handler';

export type ApiV2PublicContext = ApiV1PublicContext;
export type ApiV2AuthedContext = ApiV1AuthedContext;

type HandlerOptions = {
  endpoint: string;
  auth?: boolean;
  allowSessionAuth?: boolean;
  rateLimit?: boolean;
  monthlyLimit?: boolean;
  meter?: boolean;
};

export async function handleApiV2(
  request: Request,
  options: HandlerOptions & {
    auth: false;
    rateLimit?: false;
    monthlyLimit?: false;
    meter?: boolean;
  },
  handler: (ctx: ApiV2PublicContext) => Promise<Response>
): Promise<Response>;
export async function handleApiV2(
  request: Request,
  options: HandlerOptions,
  handler: (ctx: ApiV2AuthedContext) => Promise<Response>
): Promise<Response>;
export async function handleApiV2(
  request: Request,
  options: HandlerOptions,
  handler:
    | ((ctx: ApiV2PublicContext) => Promise<Response>)
    | ((ctx: ApiV2AuthedContext) => Promise<Response>)
): Promise<Response> {
  return await handleApiV1(
    request,
    options as Parameters<typeof handleApiV1>[1],
    handler as Parameters<typeof handleApiV1>[2]
  );
}
