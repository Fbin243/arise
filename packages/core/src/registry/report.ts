export class Report {
  constructor(
    readonly where: string,
    readonly problems: string[],
  ) {}

  add(message: string): void {
    this.problems.push(`${this.where}: ${message}`);
  }
}
