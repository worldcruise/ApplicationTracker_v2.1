export interface Page {
  id: string;
  title: string;
  description: string;
}

export function renderPage(container: HTMLElement, page: Page): void {
  const heading = document.createElement("h2");
  const description = document.createElement("p");
  heading.textContent = page.title;
  description.textContent = page.description;
  container.replaceChildren(heading, description);
}
