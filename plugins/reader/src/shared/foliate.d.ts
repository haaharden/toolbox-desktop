declare module 'foliate-js/epub.js' {
  type Toc = { label: string; href: string; subitems?: Toc[] }
  export class EPUB {
    constructor(loader: {
      loadText(path: string): string | undefined
      loadBlob(path: string): Blob | undefined
      getSize(path: string): number
      sha1(value: string): Promise<ArrayBuffer>
    })
    init(): Promise<EPUB>
    metadata: { title?: string | Record<string, string>; author?: unknown }
    getCover(): Promise<Blob | null>
    toc?: Toc[]
    sections: {
      id: string
      cfi: string
      createDocument(): Promise<Document>
      resolveHref(href: string): string
    }[]
    destroy(): void
  }
}
declare module 'foliate-js/epubcfi.js' {
  export function fromRange(range: Range): string
  export function joinIndir(a: string, b: string): string
}
