import * as vscode from 'vscode';
import {
  dashboardUrl, Environment, Feature, findFlagRefs, findMissingFlagRefs, FlagsmithClient, formatValue, isProtected,
  Project, Snapshot, unusedFlags,
} from './core';

const SECRET_KEY = 'flagsmithLens.apiKey';
let snapshot: Snapshot | undefined;
let client: FlagsmithClient | undefined;
const changed = new vscode.EventEmitter<void>();

const cfg = () => vscode.workspace.getConfiguration('flagsmithLens');
const names = () => snapshot?.features.map((f) => f.name) ?? [];
const stateOf = (env: Environment, f: Feature) => snapshot?.states.get(`${env.id}:${f.id}`);

export async function activate(ctx: vscode.ExtensionContext) {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'flagsmithLens.refresh';
  status.show();
  const diagnostics = vscode.languages.createDiagnosticCollection('flagsmith');
  const tree = new FlagTree();
  const treeView = vscode.window.createTreeView('flagsmithLens.flags', { treeDataProvider: tree, showCollapseAll: true });

  async function refresh(interactive = false) {
    // Env var fallback for Codespaces, devcontainers and CI where nobody can paste a key.
    const apiKey = (await ctx.secrets.get(SECRET_KEY)) || process.env.FLAGSMITH_API_KEY;
    if (!apiKey) {
      status.text = '$(flag) Flagsmith: set API key';
      status.command = 'flagsmithLens.setApiKey';
      if (interactive) vscode.commands.executeCommand('flagsmithLens.setApiKey');
      return;
    }
    status.command = 'flagsmithLens.refresh';
    client = new FlagsmithClient(cfg().get<string>('apiUrl')!, apiKey);
    try {
      const project = await pickProject(client, interactive);
      if (!project) { status.text = '$(flag) Flagsmith: pick a project'; return; }
      snapshot = await client.snapshot(project);
      status.text = `$(flag) ${project.name}: ${snapshot.features.length} flags`;
      status.tooltip = `Flagsmith Lens, ${snapshot.environments.length} environments. Click to refresh.`;
    } catch (e) {
      status.text = '$(warning) Flagsmith: offline';
      status.tooltip = (e as Error).message;
      if (interactive) vscode.window.showErrorMessage((e as Error).message);
    }
    changed.fire();
    vscode.workspace.textDocuments.forEach(updateDiagnostics);
  }

  function updateDiagnostics(doc: vscode.TextDocument) {
    if (!snapshot || doc.uri.scheme !== 'file') return;
    const known = new Set(names());
    diagnostics.set(doc.uri, findMissingFlagRefs(doc.getText(), known).map((r) => {
      const d = new vscode.Diagnostic(
        new vscode.Range(doc.positionAt(r.index), doc.positionAt(r.index + r.length)),
        `Flag "${r.name}" does not exist in Flagsmith project "${snapshot!.project.name}".`,
        vscode.DiagnosticSeverity.Warning,
      );
      d.source = 'Flagsmith Lens';
      d.code = 'missing-flag';
      return d;
    }));
  }

  async function toggle(featureName?: string, env?: Environment, enabled?: boolean) {
    if (!snapshot || !client) return vscode.window.showWarningMessage('Flagsmith Lens is not connected yet.');
    const feature = snapshot.features.find((f) => f.name === featureName)
      ?? await vscode.window.showQuickPick(snapshot.features.map((f) => ({ label: f.name, f })), { title: 'Toggle which flag?' }).then((p) => p?.f);
    if (!feature) return;
    if (!env) {
      const pick = await vscode.window.showQuickPick(snapshot.environments.map((e) => {
        const s = stateOf(e, feature);
        return { label: `${s?.enabled ? '🟢' : '🔴'} ${e.name}`, description: s?.enabled ? 'on → turn off' : 'off → turn on', e };
      }), { title: `Toggle "${feature.name}" in…` });
      env = pick?.e;
    }
    if (!env) return;
    const state = stateOf(env, feature);
    if (!state) return vscode.window.showErrorMessage(`No state for "${feature.name}" in ${env.name}.`);
    const target = enabled ?? !state.enabled;
    if (target === state.enabled) return;

    if (isProtected(env.name, cfg().get<string>('protectedEnvironments') ?? 'prod')) {
      const ok = await vscode.window.showWarningMessage(
        `Turn ${target ? 'ON' : 'OFF'} "${feature.name}" in ${env.name}?`,
        { modal: true, detail: 'This environment is protected. The change is live for real users as soon as you confirm.' },
        'Yes, change it',
      );
      if (ok !== 'Yes, change it') { changed.fire(); return; }
    }
    try {
      await client.setEnabled(env.api_key, state.id, target);
      state.enabled = target;
      changed.fire();
      vscode.window.setStatusBarMessage(`$(check) ${feature.name} is now ${target ? 'ON' : 'OFF'} in ${env.name}`, 4000);
    } catch (e) {
      vscode.window.showErrorMessage((e as Error).message);
    }
    refresh();
  }

  async function findUnused() {
    if (!snapshot) return vscode.window.showWarningMessage('Flagsmith Lens is not connected yet.');
    const all = names();
    const referenced = new Set<string>();
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Scanning workspace for flag usage…' }, async () => {
      const files = await vscode.workspace.findFiles(cfg().get<string>('include')!, cfg().get<string>('exclude')!, 5000);
      for (const uri of files) {
        const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
        findFlagRefs(text, all).forEach((r) => referenced.add(r.name));
      }
    });
    const unused = unusedFlags(snapshot.features, referenced);
    if (unused.length === 0) return vscode.window.showInformationMessage('Every Flagsmith flag is referenced in this workspace. 🎉');
    const base = dashboardUrl(cfg().get<string>('apiUrl')!);
    const pick = await vscode.window.showQuickPick(unused.map((f) => {
      const on = snapshot!.environments.filter((e) => stateOf(e, f)?.enabled).map((e) => e.name);
      return { label: `$(trash) ${f.name}`, description: on.length ? `on in ${on.join(', ')}` : 'off everywhere', f };
    }), { title: `${unused.length} flag(s) not referenced in code: candidates for cleanup. Pick one to open in Flagsmith.` });
    if (pick) vscode.env.openExternal(vscode.Uri.parse(`${base}/project/${snapshot.project.id}/environment/${snapshot.environments[0]?.api_key}/features?search=${encodeURIComponent(pick.f.name)}`));
  }

  const selector: vscode.DocumentSelector = { scheme: 'file' };
  ctx.subscriptions.push(
    status, diagnostics, treeView,
    vscode.languages.registerCodeLensProvider(selector, new FlagCodeLens()),
    vscode.languages.registerHoverProvider(selector, new FlagHover()),
    vscode.languages.registerCodeActionsProvider(selector, new CreateFlagAction(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand('flagsmithLens.refresh', () => refresh(true)),
    vscode.commands.registerCommand('flagsmithLens.toggle', (name?: string) => toggle(name)),
    vscode.commands.registerCommand('flagsmithLens.findUnused', findUnused),
    vscode.commands.registerCommand('flagsmithLens.selectProject', async () => {
      await cfg().update('projectId', 0, vscode.ConfigurationTarget.Workspace);
      refresh(true);
    }),
    vscode.commands.registerCommand('flagsmithLens.setApiKey', async () => {
      const key = await vscode.window.showInputBox({
        title: 'Flagsmith Organisation API key',
        prompt: 'Organisation settings → API Keys in your Flagsmith dashboard. Stored in VS Code Secret Storage.',
        password: true, ignoreFocusOut: true,
      });
      if (key) { await ctx.secrets.store(SECRET_KEY, key.trim()); refresh(true); }
    }),
    vscode.commands.registerCommand('flagsmithLens.createFlag', async (name: string) => {
      if (!snapshot || !client) return;
      try {
        await client.createFeature(snapshot.project.id, name);
        vscode.window.showInformationMessage(`Created flag "${name}" in ${snapshot.project.name} (off in every environment).`);
      } catch (e) { vscode.window.showErrorMessage((e as Error).message); }
      refresh();
    }),
    vscode.commands.registerCommand('flagsmithLens.openDashboard', () => {
      const base = dashboardUrl(cfg().get<string>('apiUrl')!);
      vscode.env.openExternal(vscode.Uri.parse(snapshot ? `${base}/project/${snapshot.project.id}/environment/${snapshot.environments[0]?.api_key}/features` : base));
    }),
    treeView.onDidChangeCheckboxState((e) => {
      for (const [item, checked] of e.items) {
        if (item instanceof EnvItem) toggle(item.feature.name, item.env, checked === vscode.TreeItemCheckboxState.Checked);
      }
    }),
    vscode.workspace.onDidOpenTextDocument(updateDiagnostics),
    vscode.workspace.onDidChangeTextDocument((e) => updateDiagnostics(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => diagnostics.delete(d.uri)),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('flagsmithLens') && refresh()),
    { dispose: () => clearInterval(timer) },
  );

  const seconds = Math.max(5, cfg().get<number>('refreshSeconds') ?? 30);
  const timer = setInterval(() => refresh(), seconds * 1000);
  refresh();

  async function pickProject(c: FlagsmithClient, interactive: boolean): Promise<Project | undefined> {
    const projects = await c.projects();
    const id = cfg().get<number>('projectId');
    const saved = projects.find((p) => p.id === id);
    if (saved) return saved;
    if (projects.length === 1) return projects[0];
    if (!interactive) return undefined;
    const pick = await vscode.window.showQuickPick(projects.map((p) => ({ label: p.name, p })), { title: 'Which Flagsmith project does this workspace use?' });
    if (pick) await cfg().update('projectId', pick.p.id, vscode.ConfigurationTarget.Workspace);
    return pick?.p;
  }
}

class FlagCodeLens implements vscode.CodeLensProvider {
  onDidChangeCodeLenses = changed.event;
  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    if (!snapshot || !cfg().get<boolean>('codeLens')) return [];
    const seen = new Set<string>();
    return findFlagRefs(doc.getText(), names()).flatMap((r) => {
      const line = doc.positionAt(r.index).line;
      if (seen.has(`${line}:${r.name}`)) return [];
      seen.add(`${line}:${r.name}`);
      const f = snapshot!.features.find((x) => x.name === r.name)!;
      const parts = snapshot!.environments.map((e) => {
        const s = stateOf(e, f);
        const v = formatValue(s?.feature_state_value, 16);
        return `${s?.enabled ? '🟢' : '🔴'} ${e.name}${v ? ` ${v}` : ''}`;
      });
      return [new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
        title: `⚑ ${r.name}   ${parts.join('   ')}`,
        tooltip: 'Click to toggle this flag in an environment',
        command: 'flagsmithLens.toggle',
        arguments: [r.name],
      })];
    });
  }
}

class FlagHover implements vscode.HoverProvider {
  provideHover(doc: vscode.TextDocument, pos: vscode.Position) {
    if (!snapshot) return;
    const offset = doc.offsetAt(pos);
    const ref = findFlagRefs(doc.getText(), names()).find((r) => offset >= r.index && offset <= r.index + r.length);
    if (!ref) return;
    const f = snapshot.features.find((x) => x.name === ref.name)!;
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: ['flagsmithLens.toggle'] };
    md.appendMarkdown(`**$(flag) ${f.name}**${f.description ? `, ${f.description}` : ''}\n\n| Environment | State | Value |\n|---|---|---|\n`);
    for (const e of snapshot.environments) {
      const s = stateOf(e, f);
      md.appendMarkdown(`| ${e.name} | ${s?.enabled ? '🟢 on' : '🔴 off'} | ${formatValue(s?.feature_state_value, 40) || '·'} |\n`);
    }
    md.appendMarkdown(`\n[Toggle…](command:flagsmithLens.toggle?${encodeURIComponent(JSON.stringify([f.name]))})`);
    return new vscode.Hover(md, new vscode.Range(doc.positionAt(ref.index), doc.positionAt(ref.index + ref.length)));
  }
}

class CreateFlagAction implements vscode.CodeActionProvider {
  provideCodeActions(_doc: vscode.TextDocument, _range: vscode.Range, ctx: vscode.CodeActionContext) {
    return ctx.diagnostics.filter((d) => d.code === 'missing-flag').map((d) => {
      const name = /"([^"]+)"/.exec(d.message)![1];
      const action = new vscode.CodeAction(`Create flag "${name}" in Flagsmith`, vscode.CodeActionKind.QuickFix);
      action.command = { title: action.title, command: 'flagsmithLens.createFlag', arguments: [name] };
      action.diagnostics = [d];
      action.isPreferred = true;
      return action;
    });
  }
}

class FeatureItem extends vscode.TreeItem {
  constructor(public feature: Feature) {
    super(feature.name, vscode.TreeItemCollapsibleState.Collapsed);
    const on = snapshot!.environments.filter((e) => stateOf(e, feature)?.enabled).length;
    this.description = `${on}/${snapshot!.environments.length} on`;
    this.tooltip = feature.description ?? undefined;
    this.iconPath = new vscode.ThemeIcon('flag');
    this.contextValue = 'feature';
  }
}

class EnvItem extends vscode.TreeItem {
  constructor(public feature: Feature, public env: Environment) {
    super(env.name, vscode.TreeItemCollapsibleState.None);
    const s = stateOf(env, feature);
    this.checkboxState = s?.enabled ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
    this.description = formatValue(s?.feature_state_value, 40);
  }
}

class FlagTree implements vscode.TreeDataProvider<vscode.TreeItem> {
  onDidChangeTreeData = changed.event;
  getTreeItem(item: vscode.TreeItem) { return item; }
  getChildren(item?: vscode.TreeItem): vscode.TreeItem[] {
    if (!snapshot) return [];
    if (!item) return [...snapshot.features].sort((a, b) => a.name.localeCompare(b.name)).map((f) => new FeatureItem(f));
    if (item instanceof FeatureItem) return snapshot.environments.map((e) => new EnvItem(item.feature, e));
    return [];
  }
}

export function deactivate() {}
