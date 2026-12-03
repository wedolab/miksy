// Тело запроса JSON-RPC в заглушках MCP-серверов (тесты и живые проверки моста): разобранный JSON или null (не JSON)
export type RpcMessage = { jsonrpc?: string; id?: unknown; method?: string; params?: any; result?: any };
export const rpcBody = (req: Request): Promise<RpcMessage | null> => req.json().then((b) => b as RpcMessage, () => null);
