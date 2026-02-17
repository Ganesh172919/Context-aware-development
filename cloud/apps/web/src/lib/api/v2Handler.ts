import { handleApiV1, type ApiV1AuthedContext, type ApiV1PublicContext } from './v1Handler';

export type ApiV2PublicContext = ApiV1PublicContext;
export type ApiV2AuthedContext = ApiV1AuthedContext;

export const handleApiV2 = handleApiV1;
