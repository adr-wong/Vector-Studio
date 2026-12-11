/**
 * layout.ts — the editor's layout shell (header + 3-column body).
 * Pure DOM construction: builds the exact structure app.ts used to build
 * inline. No wiring and no behavior — callers append their buttons and
 * panels to the returned refs afterwards. Ids/structure/order are part of
 * the contract with the UI redesign (must not change here).
 */

export interface LayoutShell {
  shell: HTMLDivElement;
  header: HTMLElement;
  status: HTMLDivElement;
  canvasContainer: HTMLDivElement;
  previewContainer: HTMLDivElement;
  toolsContainer: HTMLDivElement;
  propsContainer: HTMLDivElement;
}

/** Construct the layout shell (does NOT attach it to the document). */
export function createLayoutShell(): LayoutShell {
  const shell = document.createElement('div');
  shell.style.cssText = `
    display: flex;
    flex-direction: column;
    height: 100vh;
    font-family: system-ui, -apple-system, sans-serif;
    color: #0f172a;
  `;

  const header = document.createElement('header');
  header.style.cssText = `
    padding: 12px 16px; background: #0f172a; color: #ffffff;
    display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #334155;
  `;
  const appTitle = document.createElement('div');
  appTitle.textContent = 'Vector Studio';
  appTitle.style.cssText = 'font-weight: 700; font-size: 18px; letter-spacing: 0.05em;';
  const status = document.createElement('div');
  status.id = 'vs-status';
  status.style.cssText = 'margin-left: auto; font-size: 12px; color: #94a3b8;';
  header.appendChild(appTitle);
  header.appendChild(status);
  shell.appendChild(header);

  const body = document.createElement('div');
  body.style.cssText = `
    display: flex; flex: 1; overflow: hidden; gap: 12px; padding: 12px;
  `;

  // Left: canvas.
  const left = document.createElement('div');
  left.style.cssText = `flex: 1 1 0; display: flex; flex-direction: column; gap: 10px; min-width: 300px; min-height: 0;`;
  const canvasLabel = document.createElement('div');
  canvasLabel.textContent = 'Canvas';
  canvasLabel.style.cssText =
    'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
  const canvasContainer = document.createElement('div');
  canvasContainer.style.cssText = 'flex: 1 1 0; height: 100%;';
  left.appendChild(canvasLabel);
  left.appendChild(canvasContainer);

  // Center: preview.
  const center = document.createElement('div');
  center.style.cssText = `flex: 1 1 0; display: flex; flex-direction: column; gap: 10px; min-width: 300px; min-height: 0;`;
  const previewLabel = document.createElement('div');
  previewLabel.textContent = 'Preview';
  previewLabel.style.cssText =
    'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
  const previewContainer = document.createElement('div');
  previewContainer.style.cssText = 'flex: 1 1 0; height: 100%;';
  center.appendChild(previewLabel);
  center.appendChild(previewContainer);

  // Right: panels.
  const right = document.createElement('div');
  right.style.cssText = `display: flex; flex-direction: column; gap: 10px; width: 300px; flex-shrink: 0; min-height: 0; overflow: hidden;`;
  const toolsContainer = document.createElement('div');
  toolsContainer.style.cssText = `display: flex; flex-direction: column; gap: 8px; max-height: 60%; overflow-y: auto; min-height: 0;`;
  const propsContainer = document.createElement('div');
  propsContainer.style.cssText = `flex: 1 1 auto; overflow-y: auto; min-height: 0;`;
  right.appendChild(toolsContainer);
  right.appendChild(propsContainer);

  body.appendChild(left);
  body.appendChild(center);
  body.appendChild(right);
  shell.appendChild(body);

  return { shell, header, status, canvasContainer, previewContainer, toolsContainer, propsContainer };
}
