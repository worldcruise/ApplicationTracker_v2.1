export function readPageContext(page: Document = document): { title: string; url: string } {
  return { title: page.title, url: page.URL };
}
