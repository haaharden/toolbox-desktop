export interface WebhookNotifier {
  dispatch(event: string, keys: string[], payload: Record<string, unknown>): Promise<void>
}
