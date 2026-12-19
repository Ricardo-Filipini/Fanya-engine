/**
 * Godot-inspired SceneTree implemented natively in TypeScript (zero external engine deps).
 * Provides deterministic lifecycle hooks (_enterTree, _ready, _process, _physicsProcess, queueFree).
 */
export class SceneNode {
  readonly name: string;
  parent: SceneNode | null = null;
  children: SceneNode[] = [];
  protected entered = false;
  protected ready = false;
  protected queuedForFree = false;

  constructor(name: string) {
    this.name = name;
  }

  addChild(child: SceneNode): SceneNode {
    if (child.parent) {
      child.parent.removeChild(child);
    }
    child.parent = this;
    this.children.push(child);
    if (this.entered) {
      child.propagateEnter();
      child.propagateReady();
    }
    return child;
  }

  removeChild(child: SceneNode): void {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.propagateExit();
      child.parent = null;
    }
  }

  getNode<T extends SceneNode = SceneNode>(path: string): T | null {
    const segments = path.split('/').filter(Boolean);
    let current: SceneNode | null = this;
    for (const seg of segments) {
      if (!current) return null;
      if (seg === '..') {
        current = current.parent;
      } else {
        current = current.children.find((c) => c.name === seg) ?? null;
      }
    }
    return current as T | null;
  }

  queueFree(): void {
    this.queuedForFree = true;
    for (const child of this.children) {
      child.queueFree();
    }
  }

  isQueuedForFree(): boolean {
    return this.queuedForFree;
  }

  _enterTree(): void {}
  _ready(): void {}
  _exitTree(): void {}
  _process(_dt: number): void {}
  _physicsProcess(_fixedDt: number): void {}

  propagateEnter(): void {
    if (this.entered) return;
    this.entered = true;
    this._enterTree();
    for (const child of this.children) {
      child.propagateEnter();
    }
  }

  propagateReady(): void {
    if (this.ready) return;
    for (const child of this.children) {
      child.propagateReady();
    }
    this.ready = true;
    this._ready();
  }

  propagateExit(): void {
    for (const child of this.children) {
      child.propagateExit();
    }
    if (this.entered) {
      this._exitTree();
      this.entered = false;
      this.ready = false;
    }
  }

  propagatePhysics(fixedDt: number): void {
    if (this.queuedForFree) return;
    this._physicsProcess(fixedDt);
    for (const child of this.children) {
      child.propagatePhysics(fixedDt);
    }
  }

  propagateProcess(dt: number): void {
    if (this.queuedForFree) return;
    this._process(dt);
    for (const child of this.children) {
      child.propagateProcess(dt);
    }
  }

  flushFreed(): void {
    for (let i = this.children.length - 1; i >= 0; i--) {
      const child = this.children[i];
      if (child.queuedForFree) {
        child.propagateExit();
        child.parent = null;
        this.children.splice(i, 1);
      } else {
        child.flushFreed();
      }
    }
  }
}

export class SceneTree {
  readonly root: SceneNode;

  constructor(rootName = 'Root') {
    this.root = new SceneNode(rootName);
    this.root.propagateEnter();
    this.root.propagateReady();
  }

  stepPhysics(fixedDt: number): void {
    this.root.propagatePhysics(fixedDt);
  }

  stepProcess(dt: number): void {
    this.root.propagateProcess(dt);
    this.root.flushFreed();
  }
}
