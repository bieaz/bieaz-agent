export interface CrawlQueueItem {
  readonly url: string
  readonly depth: number
}

export class CrawlQueue {
  private readonly items: CrawlQueueItem[] = []
  private head = 0

  enqueue(item: CrawlQueueItem): void {
    this.items.push(item)
  }

  dequeue(): CrawlQueueItem | undefined {
    const item = this.items[this.head]
    if (item !== undefined) this.head++
    return item
  }

  get size(): number {
    return this.items.length - this.head
  }
}
