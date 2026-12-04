// Runs in <head> before the page paints: a signed-in visitor skips the landing flash and sees a loading skeleton instead.
try { if (localStorage.getItem("at_signed") === "1") document.documentElement.classList.add("signed"); } catch (e) {}
