declare const __BUILD_ID__: string;

/** True when the worker belongs to a different build than this page and we have not already reloaded for it. Pure. */
export function shouldReload(pageBuild: string, workerBuild: unknown, reloadedFor: string | null): boolean {
  return (
    typeof workerBuild === 'string' &&
    workerBuild !== '' &&
    !workerBuild.includes('__') &&
    workerBuild !== pageBuild &&
    workerBuild !== reloadedFor
  );
}

/** Registers the worker, checks for a new one whenever the app comes back to the front, and reloads once when a newer build has taken over. */
export function registerServiceWorker(): void {
  // Shown on the welcome page through CSS, so a person can see on the phone which build is running.
  const pageBuild = __BUILD_ID__;
  document.documentElement.dataset.build = pageBuild;
  document.documentElement.style.setProperty('--build-stamp', JSON.stringify('Build ' + pageBuild + ' IST'));
  if (!('serviceWorker' in navigator)) return;

  const KEY = 'saathi-reloaded-for';
  const readSaved = (): string | null => {
    try {
      return sessionStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const save = (build: string): boolean => {
    try {
      sessionStorage.setItem(KEY, build);
      return true;
    } catch {
      // Storage is blocked: the reload could not be remembered, so it is not done at all.
      return false;
    }
  };

  // An app left open across a deploy still runs the old page while the new worker has already
  // deleted the old files. Reloading only once per worker build avoids a loop if the page cannot be fetched.
  const check = (): void => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) return;
    const channel = new MessageChannel();
    channel.port1.onmessage = (e: MessageEvent) => {
      const build: unknown = e.data?.build;
      if (shouldReload(pageBuild, build, readSaved()) && save(build as string)) window.location.reload();
    };
    controller.postMessage({ type: 'saathi-build' }, [channel.port2]);
  };

  navigator.serviceWorker.addEventListener('controllerchange', check);

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        check();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  });
}
