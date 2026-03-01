export class Logger {
  private prefix: string;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  public info(message: string, ...meta: any[]): void {
    console.info(`[INFO] [${this.prefix}] ${message}`, ...meta);
  }

  public warn(message: string, ...meta: any[]): void {
    console.warn(`[WARN] [${this.prefix}] ${message}`, ...meta);
  }

  public error(message: string, ...meta: any[]): void {
    console.error(`[ERROR] [${this.prefix}] ${message}`, ...meta);
  }

  public debug(message: string, ...meta: any[]): void {
    console.debug(`[DEBUG] [${this.prefix}] ${message}`, ...meta);
  }
}
