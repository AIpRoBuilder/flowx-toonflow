import { describe, expect, test } from "bun:test";
import plugin from "../../packages/tools/flowxBridge/src/index.ts";

function notFound(path: string): Error {
  return Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
}

function createMockFiles() {
  const files = new Map<string, Uint8Array>();
  let panics = 0;
  const api = {
    readFile: async (path: string, _readOnly?: boolean, options?: { maxBytes?: number }) => {
      const value = files.get(path);
      if (!value) throw notFound(path);
      const limit = options?.maxBytes;
      return Buffer.from(limit === undefined ? value : value.subarray(0, limit));
    },
    access: async (path: string) => {
      if (!files.has(path)) throw notFound(path);
    },
    stat: async (path: string) => {
      const value = files.get(path);
      if (!value) throw notFound(path);
      return { size: value.byteLength, isFile: () => true };
    },
    readdir: async () => [...files.keys()],
    detectImageMimeType: async () => "image/png",
    writeFile: async (path: string, content: string | Uint8Array) => {
      files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content);
    },
    mkdir: async () => {},
    rename: async (path: string, target: string) => {
      const value = files.get(path);
      if (!value) throw notFound(path);
      files.delete(path);
      files.set(target, value);
    },
    remove: async (path: string) => {
      files.delete(path);
    },
    copyFile: async (path: string, target: string) => {
      const value = files.get(path);
      if (!value) throw notFound(path);
      files.set(target, value);
    },
    importImage: async () => {
      panics++;
      throw new Error("not used");
    },
  };
  return { files, api, get panics() { return panics; } };
}

function createMockContext() {
  const store = createMockFiles();
  let imageCalls = 0;
  const media = {
    listModels: async () => [{
      providerId: "toonflow",
      providerLabel: "Toonflow",
      modelId: "image-1",
      label: "Image 1",
      type: "image",
      imageSizes: ["1024x1024"],
      imageRatios: ["1:1", "3:4"],
    }],
    generateImage: async (request: any) => {
      imageCalls++;
      const path = `${request.outputDirectory}/generated.png`;
      await store.api.writeFile(path, new Uint8Array([137, 80, 78, 71]));
      return [{ path, mimeType: "image/png", mediaType: "image" as const }];
    },
    generateVideo: async () => {
      throw new Error("not used");
    },
    generateAudio: async () => {
      throw new Error("not used");
    },
  };
  const nodes = new Map<string, { id: string; type: string; label?: string }>();
  const nodeToolCalls: Array<{ nodeId: string; name: string; args: Record<string, unknown> }> = [];
  const connections: Array<Record<string, unknown>> = [];
  let nextNode = 1;
  const canvasCalls: string[] = [];
  const canvas = {
    id: "comic/canvas.json",
    tools: [],
    async call(request: { name: string; args: Record<string, any> }) {
      canvasCalls.push(request.name);
      if (request.name === "getCanvas") {
        return {
          availableNodeTypes: [
            { type: "flowxArtifact", label: "FlowX 产物" },
            { type: "flowxWorkflow", label: "FlowX 工作流状态" },
          ],
          hasMore: false,
        };
      }
      if (request.name === "addNode") {
        const id = `node-${nextNode++}`;
        const node = { id, type: request.args.type, label: request.args.label };
        nodes.set(id, node);
        return { node };
      }
      if (request.name === "getCanvasNodes") {
        const id = request.args.nodeIds[0];
        if (!nodes.has(id)) throw new Error("节点不存在");
        return { nodes: [{ id }] };
      }
      if (request.name === "getNodeTools") {
        const nodeId = request.args.nodeIds[0];
        const node = nodes.get(nodeId);
        return {
          nodeTools: [{
            nodeId,
            name: node?.type === "flowxWorkflow" ? "node:setWorkflowSnapshot" : "node:setArtifact",
            description: "set node content",
            parameters: {},
          }],
        };
      }
      if (request.name === "nodeTools") {
        nodeToolCalls.push({ nodeId: request.args.nodeId, name: request.args.name, args: request.args.args });
        return { ok: true };
      }
      if (request.name === "connectNodes") {
        connections.push(...request.args.connections);
        return { edges: [] };
      }
      throw new Error(`unexpected canvas call ${request.name}`);
    },
  };
  const context = {
    cwd: "/workspace",
    config: {},
    files: store.api,
    media,
    canvas,
    resolvePath: async (path: string) => `/workspace/${path}`,
    writeFile: store.api.writeFile,
    requireDirectModelAccess: () => {},
    asr: { transcribe: async () => "" },
    model: {} as any,
    sdk: {} as any,
  };
  return {
    context,
    store,
    nodes,
    nodeToolCalls,
    connections,
    canvasCalls,
    get imageCalls() { return imageCalls; },
  };
}

async function tool(context: any, name: string) {
  const tools = await plugin.createTools(context);
  const found = tools.find(item => item.name === name);
  if (!found) throw new Error(`tool ${name} not registered`);
  return found;
}

const action = {
  actionId: "flowx_run_001_generate_character_refs_a1",
  workflowId: "comic_production",
  workflowVersion: "v1",
  runId: "run_001",
  stepId: "generate_character_refs",
  prompt: "Character reference sheet",
  outputDirectory: "flowx/comic/characters",
  ratio: "3:4",
};

describe("flowxBridge runtime", () => {
  test("validates config and registers context-dependent tools", async () => {
    const mock = createMockContext();
    expect(plugin.validateConfig({})).toMatchObject({ outputRoot: "flowx", canvasNodeType: "flowxArtifact" });
    const names = (await plugin.createTools(mock.context)).map(item => item.name).sort();
    expect(names).toContain("flowxListMediaModels");
    expect(names).toContain("flowxGenerateImage");
    expect(names).toContain("flowxGetMediaAction");
    expect(names).toContain("flowxSyncCanvas");
    expect(names).not.toContain("flowxProcessMedia");
  });

  test("generates once and reuses the completed action", async () => {
    const mock = createMockContext();
    const generate = await tool(mock.context, "flowxGenerateImage");
    const first = await generate.execute("1", action, undefined, undefined, mock.context as any);
    expect((first.details as any).status).toBe("completed");
    expect((first.details as any).artifacts[0].path).toBe("flowx/comic/characters/generated.png");
    expect(mock.imageCalls).toBe(1);

    const second = await generate.execute("2", action, undefined, undefined, mock.context as any);
    expect((second.details as any).status).toBe("completed");
    expect(mock.imageCalls).toBe(1, "completed action must not call the provider again");
  });

  test("rejects the same actionId with a different request", async () => {
    const mock = createMockContext();
    const generate = await tool(mock.context, "flowxGenerateImage");
    await generate.execute("1", action, undefined, undefined, mock.context as any);
    await expect(generate.execute("2", { ...action, prompt: "different" }, undefined, undefined, mock.context as any))
      .rejects.toThrow(/MEDIA_ACTION_CONFLICT/);
  });

  test("syncs a manifest idempotently and updates changed items", async () => {
    const mock = createMockContext();
    const generate = await tool(mock.context, "flowxGenerateImage");
    const generated = await generate.execute("1", action, undefined, undefined, mock.context as any);
    const artifact = (generated.details as any).artifacts[0];
    const manifest = {
      schemaVersion: "1.0",
      integrationId: "flowx-toonflow",
      workflowId: "comic_production",
      workflowVersion: "v1",
      runId: "run_001",
      canvasId: "comic/canvas.json",
      items: [{
        projectionId: "comic.character_design",
        sourceNodeId: "character_design",
        label: "Character Design",
        kind: "image",
        status: "completed",
        artifacts: [artifact],
      }],
      relations: [],
    };
    const sync = await tool(mock.context, "flowxSyncCanvas");
    const first = await sync.execute("1", { manifest }, undefined, undefined, mock.context as any);
    expect((first.details as any).created).toEqual(["comic.character_design"]);
    expect(mock.nodes.size).toBe(1);
    expect(mock.nodeToolCalls.length).toBe(1);

    const second = await sync.execute("2", { manifest }, undefined, undefined, mock.context as any);
    expect((second.details as any).unchanged).toEqual(["comic.character_design"]);
    expect(mock.nodes.size).toBe(1);
    expect(mock.nodeToolCalls.length).toBe(1);

    const changed = structuredClone(manifest);
    changed.items[0]!.summary = "Updated summary";
    const third = await sync.execute("3", { manifest: changed }, undefined, undefined, mock.context as any);
    expect((third.details as any).updated).toEqual(["comic.character_design"]);
    expect(mock.nodes.size).toBe(1);
    expect(mock.nodeToolCalls.length).toBe(2);
  });

  test("uses flowxWorkflow for workflow projection items", async () => {
    const mock = createMockContext();
    const manifest = {
      schemaVersion: "1.0",
      integrationId: "flowx-toonflow",
      workflowId: "comic_production",
      workflowVersion: "v1",
      runId: "run_001",
      items: [{
        projectionId: "comic.workflow",
        sourceNodeId: "generate_shot_videos",
        label: "Comic Workflow",
        kind: "workflow",
        status: "running",
        artifacts: [],
        summary: "Generating shot 3",
      }],
      relations: [],
    };
    const sync = await tool(mock.context, "flowxSyncCanvas");
    const result = await sync.execute("1", { manifest }, undefined, undefined, mock.context as any);
    expect((result.details as any).created).toEqual(["comic.workflow"]);
    expect([...mock.nodes.values()][0]?.type).toBe("flowxWorkflow");
    expect(mock.nodeToolCalls[0]?.name).toBe("node:setWorkflowSnapshot");
    expect(mock.nodeToolCalls[0]?.args).toMatchObject({
      workflowId: "comic_production",
      status: "running",
      currentStep: "generate_shot_videos",
    });
  });

  test("materializes inline text and connects relations", async () => {
    const mock = createMockContext();
    const manifest = {
      schemaVersion: "1.0",
      integrationId: "flowx-toonflow",
      workflowId: "comic_production",
      workflowVersion: "v1",
      runId: "run_001",
      items: [
        {
          projectionId: "comic.storyboard",
          sourceNodeId: "create_storyboard",
          label: "Storyboard",
          kind: "text",
          status: "completed",
          artifacts: [],
          metadata: { inlineText: "Shot 1: rain" },
        },
        {
          projectionId: "comic.shot_001",
          sourceNodeId: "generate_shot_videos.shot_001",
          label: "Shot 001",
          kind: "text",
          status: "completed",
          artifacts: [],
          metadata: { inlineText: "Shot 1 video prompt" },
        },
      ],
      relations: [{
        sourceProjectionId: "comic.shot_001",
        targetProjectionId: "comic.storyboard",
        relation: "derived_from",
      }],
    };
    const sync = await tool(mock.context, "flowxSyncCanvas");
    const result = await sync.execute("1", { manifest }, undefined, undefined, mock.context as any);
    expect((result.details as any).created.length).toBe(2);
    expect([...mock.store.files.keys()].some(path => path.startsWith(".flowx/artifacts/"))).toBe(true);
    expect(mock.connections.length).toBe(1);
    expect(mock.connections[0]).toMatchObject({ sourceHandle: "text", targetHandle: "in" });
  });
});
