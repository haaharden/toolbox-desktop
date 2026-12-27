export function withFileLock<T>(targetPath: string, fn: () => Promise<T>): Promise<T>
