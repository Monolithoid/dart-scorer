const statusLine = document.querySelector<HTMLParagraphElement>("#status")!;

async function checkServer(): Promise<void> {
  try {
    const response = await fetch("/api/health");
    statusLine.textContent = response.ok ? "Server is up." : `Server error: ${response.status}`;
  } catch {
    statusLine.textContent = "Server unreachable.";
  }
}

void checkServer();
