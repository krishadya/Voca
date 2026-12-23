{
  // Words in [brackets] are dropped by that mode.
  const DEMOS = {
    raw: { said: "um so can we uh move the the meeting to Thursday no wait Friday", wrote: "um so can we uh move the the meeting to Thursday no wait Friday" },
    clean: { said: "[um] [so] can we [uh] move the [the] meeting to [Thursday] [no] [wait] Friday", wrote: "Can we move the meeting to Friday?" },
    dev: { said: "[okay] [so] [um] add a dark mode toggle to settings [and] don't touch the header", wrote: "Add a dark mode toggle to the settings page.\n\n• Do not change the header." },
  };
  const mac = document.getElementById("demo");
  const stage = mac.parentElement;
  const holding = document.getElementById("holding");
  const spoken = document.getElementById("spoken");
  const written = document.getElementById("written");
  const buttons = [...document.querySelectorAll("[data-mode]")];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let mode = "clean";
  let run = 0;
  let visible = true;

  const setPhase = (phase) => {
    mac.dataset.phase = phase;
    stage.dataset.phase = phase;
    holding.textContent = { rest: "Hold and talk", talk: "Listening", think: "Let go", done: "Done" }[phase];
  };
  const word = (text) => {
    const span = document.createElement("span");
    span.textContent = text.replace(/[[\]]/g, "");
    span.dataset.cut = String(text.startsWith("["));
    return span;
  };

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const play = async () => {
    const id = ++run;
    const stale = () => id !== run;
    while (!stale()) {
      const { said, wrote } = DEMOS[mode];
      if (still.matches || !visible) {
        spoken.replaceChildren(...said.split(" ").map(word));
        written.textContent = wrote;
        setPhase("done");
        return;
      }
      setPhase("rest");
      written.textContent = "";
      spoken.replaceChildren();
      await wait(700);
      if (stale()) return;
      setPhase("talk");
      const words = said.split(" ");
      for (const text of words) {
        await wait(190);
        if (stale()) return;
        spoken.append(word(text));
      }
      await wait(350);
      if (stale()) return;
      setPhase("think");
      spoken.querySelectorAll("[data-cut=true]").forEach((span) => span.classList.add("cut"));
      await wait(1100);
      if (stale()) return;
      written.textContent = wrote;
      setPhase("done");
      await wait(3600);
    }
  };

  buttons.forEach((button) => button.addEventListener("click", () => {
    mode = button.dataset.mode;
    buttons.forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    void play();
  }));
  still.addEventListener("change", () => void play());
  if ("IntersectionObserver" in window) {
    const watcher = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting === visible) return;
      visible = entry.isIntersecting;
      if (visible) void play();
    });
    watcher.observe(mac);
  }
  void play();

  // Loops, the counter and the page's notch follow what is on screen.
  if ("IntersectionObserver" in window && !still.matches) {
    const loops = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => target.classList.toggle("on", isIntersecting)), { threshold: .25 });
    document.querySelectorAll(".live").forEach((item) => loops.observe(item));

    const count = document.getElementById("count");
    const counter = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      counter.disconnect();
      const began = performance.now();
      const tick = (now) => {
        const seconds = Math.min(.7, (now - began) / 1000);
        count.textContent = seconds.toFixed(1);
        if (seconds < .7) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: .6 });
    counter.observe(count);

    const say = document.getElementById("pn-say");
    const sections = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) say.textContent = target.dataset.say;
    }), { rootMargin: "-45% 0px -54% 0px" });
    document.querySelectorAll("[data-say]").forEach((section) => sections.observe(section));

    // Vo looks at the pointer.
    const followers = [...document.querySelectorAll(".follow")];
    addEventListener("pointermove", ({ clientX, clientY }) => followers.forEach((vo) => {
      const box = vo.getBoundingClientRect();
      const x = clientX - box.left - box.width / 2;
      const y = clientY - box.top - box.height * .37;
      const reach = box.width * .045 / Math.max(120, Math.hypot(x, y));
      vo.style.setProperty("--x", (x * reach).toFixed(2));
      vo.style.setProperty("--y", (y * reach).toFixed(2));
    }), { passive: true });
  }

  // In the page's notch, the first click picks a Mac and a click on the yellow one downloads.
  const picks = [...document.querySelectorAll("[data-pick]")];
  picks.forEach((link) => link.addEventListener("click", (event) => {
    if (link.classList.contains("picked")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    picks.forEach((other) => other.classList.toggle("picked", other === link));
    document.getElementById("pn-hint").textContent = `Click ${link.textContent} again to download`;
  }));

  // The link itself downloads the file; this only explains what macOS asks next.
  const started = document.getElementById("started");
  document.querySelectorAll("[data-download]").forEach((link) => link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || !started.showModal) return;
    setTimeout(() => { if (!started.open) started.showModal(); }, 400);
  }));

  const openTarget = () => {
    const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    if (target instanceof HTMLDetailsElement) target.open = true;
  };
  addEventListener("hashchange", openTarget);
  openTarget();
}
