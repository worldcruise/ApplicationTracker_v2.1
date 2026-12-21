import { renderPage } from "../components/page";
import profile from "../pages/profile";
import jobQueue from "../pages/job-queue";
import resumeStudio from "../pages/resume-studio";
import applicationTracker from "../pages/application-tracker";
import settings from "../pages/settings";

const pages = [profile, jobQueue, resumeStudio, applicationTracker, settings];
const navigation = document.querySelector<HTMLElement>("#navigation")!;
const main = document.querySelector<HTMLElement>("#page")!;

function render(): void {
  const page = pages.find(({ id }) => location.hash === `#${id}`) ?? pages[0];
  const links = pages.map(({ id, title }) => {
    const link = document.createElement("a");
    link.href = `#${id}`;
    link.textContent = title;
    if (id === page.id) link.setAttribute("aria-current", "page");
    return link;
  });

  navigation.replaceChildren(...links);
  renderPage(main, page);
}

window.addEventListener("hashchange", render);
render();
