(async function () {
  try {
    const response = await fetch("/api/health", { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("Health check failed");
    const health = await response.json();
    document.documentElement.dataset.apiStatus = health.status || "unknown";
  } catch (error) {
    document.documentElement.dataset.apiStatus = "unavailable";
  }
})();