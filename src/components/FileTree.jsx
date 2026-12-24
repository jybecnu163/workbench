import React, {useCallback, useEffect, useState} from "react";
import {useWorkspaceStore} from "../store/workspaceStore";
import {useEditorStore} from "../store/editorStore";
import {useAIStore} from "../store/aiStore";
import {apiDelete, apiGet, apiPost, apiPut, subscribeEvents} from "../api";
import {FILE_TREE_PAGE_SIZE, pageItems} from "../editor/large-file";
import {buildDirStatus} from "./git-status-map";

const GIT_LABELS = {
    modified: "M",
    added: "A",
    untracked: "U",
    deleted: "D",
    renamed: "R",
};

function joinRel(dir, name) {
    return dir ? dir + "/" + name : name;
}

function dirOf(relPath) {
    const i = relPath.lastIndexOf("/");
    return i === -1 ? "" : relPath.slice(0, i);
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
    }
}

function menuItemsFor(target) {
    const items = [];
    if (!target.readOnly) {
        if (target.type === "dir") {
            items.push({label: "新建文件", action: "create-file"});
            items.push({label: "新建文件夹", action: "create-dir"});
            items.push({sep: true});
        }
        if (!target.isRoot) {
            items.push({label: "重命名", action: "rename"});
            items.push({label: "删除", action: "delete", danger: true});
            items.push({sep: true});
        }
    }
    items.push({label: "复制相对路径", action: "copy-relative"});
    items.push({label: "复制绝对路径", action: "copy-absolute"});
    if (target.type === "dir") {
        items.push({sep: true});
        items.push({label: "在终端中打开", action: "open-terminal"});
    }
    return items;
}

export default function FileTree() {
    const roots = useWorkspaceStore((s) => s.roots);
    const activeRootId = useWorkspaceStore((s) => s.activeRootId);
    const invalidateTree = useWorkspaceStore((s) => s.invalidateTree);
    const closeByPath = useEditorStore((s) => s.closeByPath);
    const renameByPath = useEditorStore((s) => s.renameByPath);
    const openFile = useEditorStore((s) => s.openFile);

    const [expanded, setExpanded] = useState({});
    const [gitStatus, setGitStatus] = useState({});
    const [menu, setMenu] = useState(null);
    const [dialog, setDialog] = useState(null);
    const [dialogValue, setDialogValue] = useState("");
    const [dialogError, setDialogError] = useState("");
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");

    const loadGitStatus = useCallback(() => {
        apiGet("/git/status")
            .then((data) => setGitStatus(data || {}))
            .catch((e) => console.warn("[FileTree] 操作失败：", e));
    }, []);

    const showNotice = useCallback((text) => {
        setNotice(text);
    }, []);

    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(""), 2200);
        return () => clearTimeout(timer);
    }, [notice]);

    useEffect(() => {
        let timer = null;
        loadGitStatus();
        const source = subscribeEvents({
            "file-change": (payload) => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    loadGitStatus();
                    // 只失效变化文件所在目录，避免整棵树反复重载
                    const root = roots.find((r) => r.id === payload?.rootId);
                    if (root && payload?.path) {
                        const base = root.path.replace(/\\/g, "/").replace(/\/+$/, "");
                        const full = payload.path.replace(/\\/g, "/");
                        if (full.startsWith(base + "/")) {
                            const rel = full.slice(base.length + 1);
                            invalidateTree(root.id, dirOf(rel));
                        }
                    }
                }, 600);
            },
        });
        return () => {
            clearTimeout(timer);
            source.close();
        };
    }, [roots, loadGitStatus, invalidateTree]);

    useEffect(() => {
        if (!menu) return;
        const close = () => setMenu(null);
        const onKey = (e) => {
            if (e.key === "Escape") setMenu(null);
        };
        window.addEventListener("mousedown", close);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("mousedown", close);
            window.removeEventListener("keydown", onKey);
        };
    }, [menu]);

    const openDialog = useCallback((kind, target) => {
        setMenu(null);
        setDialog({...target, kind});
        setDialogValue(kind === "rename" ? target.name : "");
        setDialogError("");
    }, []);

    const copyPath = useCallback(
        async (target, absolute) => {
            try {
                const text = absolute
                    ? (
                        await apiGet(
                            "/fs/absolute?rootId=" +
                            encodeURIComponent(target.rootId) +
                            "&path=" +
                            encodeURIComponent(target.isRoot ? "" : target.relPath),
                        )
                    ).absolute
                    : target.isRoot
                        ? target.name
                        : target.relPath;
                await copyText(text);
                showNotice(absolute ? "已复制绝对路径" : "已复制相对路径");
            } catch (e) {
                showNotice(e.message || "复制失败");
            }
        },
        [showNotice],
    );

    const actions = {
        openMenu: (e, target) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({
                ...target,
                x: Math.min(e.clientX, window.innerWidth - 190),
                y: Math.min(e.clientY, window.innerHeight - 280),
            });
        },
        openDialog,
        async runMenuAction(action) {
            const target = menu;
            setMenu(null);
            if (!target) return;
            if (action === "create-file") return openDialog("create-file", target);
            if (action === "create-dir") return openDialog("create-dir", target);
            if (action === "rename") return openDialog("rename", target);
            if (action === "delete") return openDialog("delete", target);
            if (action === "copy-relative") return copyPath(target, false);
            if (action === "copy-absolute") return copyPath(target, true);
            if (action === "open-terminal") {
                try {
                    await apiPost("/fs/open-terminal", {
                        rootId: target.rootId,
                        path: target.isRoot ? "" : target.relPath,
                    });
                    showNotice("已在终端中打开");
                } catch (e) {
                    showNotice(e.message || "打开终端失败");
                }
            }
        },
        async submitDialog() {
            if (!dialog || busy) return;
            const value = dialogValue.trim();
            if (dialog.kind !== "delete") {
                if (!value) {
                    setDialogError("请输入名称");
                    return;
                }
                if (dialog.kind === "rename" && value.includes("/")) {
                    setDialogError("名称不能包含 /");
                    return;
                }
            }
            setBusy(true);
            setDialogError("");
            try {
                if (dialog.kind === "create-file") {
                    const newPath = joinRel(dialog.relPath, value);
                    await apiPut("/fs/file", {
                        rootId: dialog.rootId,
                        path: newPath,
                        content: "",
                    });
                    invalidateTree(dialog.rootId, dialog.relPath);
                    openFile(dialog.rootId, newPath).catch((e) =>
                        console.warn("[FileTree] 操作失败：", e),
                    );
                    showNotice("已创建 " + value);
                } else if (dialog.kind === "create-dir") {
                    const newPath = joinRel(dialog.relPath, value);
                    await apiPost("/fs/dir", {rootId: dialog.rootId, path: newPath});
                    invalidateTree(dialog.rootId, dialog.relPath);
                    setExpanded((e) => ({
                        ...e,
                        [dialog.rootId + ":" + dialog.relPath]: true,
                    }));
                    showNotice("已创建文件夹 " + value);
                } else if (dialog.kind === "rename") {
                    const parent = dirOf(dialog.relPath);
                    const newPath = joinRel(parent, value);
                    await apiPost("/fs/rename", {
                        rootId: dialog.rootId,
                        path: dialog.relPath,
                        newPath,
                    });
                    invalidateTree(dialog.rootId, parent);
                    renameByPath(
                        dialog.rootId,
                        dialog.relPath,
                        newPath,
                        dialog.type === "file" ? value : null,
                    );
                    showNotice("已重命名为 " + value);
                } else if (dialog.kind === "delete") {
                    await apiDelete("/fs/path", {
                        rootId: dialog.rootId,
                        path: dialog.relPath,
                    });
                    invalidateTree(dialog.rootId, dirOf(dialog.relPath));
                    closeByPath(dialog.rootId, dialog.relPath);
                    showNotice("已删除 " + dialog.name);
                }
                setDialog(null);
                loadGitStatus();
            } catch (e) {
                setDialogError(e.message || "操作失败");
            } finally {
                setBusy(false);
            }
        },
        closeDialog: () => {
            if (!busy) setDialog(null);
        },
    };

    const barRoot = roots.find((r) => r.id === activeRootId) || roots[0];
    const barTarget = barRoot
        ? {
            rootId: barRoot.id,
            relPath: "",
            name: barRoot.name,
            type: "dir",
            isRoot: true,
            readOnly: !!barRoot.readOnly,
        }
        : null;

    return (
        <div className="file-tree">
            <div className="tool-window-header">
                <span>项目</span>
                <div className="tree-toolbar">
                    <button
                        title="新建文件"
                        disabled={!barTarget || barTarget.readOnly}
                        onClick={() => barTarget && openDialog("create-file", barTarget)}
                    >
                        ＋文件
                    </button>
                    <button
                        title="新建文件夹"
                        disabled={!barTarget || barTarget.readOnly}
                        onClick={() => barTarget && openDialog("create-dir", barTarget)}
                    >
                        ＋目录
                    </button>
                    <button
                        title="刷新目录树"
                        disabled={!barTarget}
                        onClick={() => {
                            if (barTarget) invalidateTree(barTarget.rootId, "");
                            loadGitStatus();
                        }}
                    >
                        ⟳
                    </button>
                </div>
            </div>
            {notice && <div className="tree-notice">{notice}</div>}
            <div className="tree-content">
                {roots.length === 0 && (
                    <div className="empty-hint">在右侧“工作目录”中添加文件夹</div>
                )}
                {roots.map((root) => {
                    const rootStatus = gitStatus[root.id] || {};
                    return (
                        <RootNode
                            key={root.id}
                            root={root}
                            expanded={expanded}
                            setExpanded={setExpanded}
                            gitStatus={rootStatus}
                            dirStatus={buildDirStatus(rootStatus)}
                            actions={actions}
                        />
                    );
                })}
            </div>
            {menu && (
                <div
                    className="tree-context-menu"
                    style={{left: menu.x, top: menu.y}}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {menuItemsFor(menu).map((item, i) =>
                        item.sep ? (
                            <div className="tree-menu-sep" key={"sep" + i}/>
                        ) : (
                            <button
                                key={item.action}
                                className={item.danger ? "danger" : ""}
                                onClick={() => actions.runMenuAction(item.action)}
                            >
                                {item.label}
                            </button>
                        ),
                    )}
                </div>
            )}
            {dialog && (
                <div className="tree-dialog-backdrop" onMouseDown={actions.closeDialog}>
                    <div className="tree-dialog" onMouseDown={(e) => e.stopPropagation()}>
                        <div className="tree-dialog-title">
                            {dialog.kind === "create-file"
                                ? "新建文件"
                                : dialog.kind === "create-dir"
                                    ? "新建文件夹"
                                    : dialog.kind === "rename"
                                        ? "重命名"
                                        : "删除确认"}
                        </div>
                        {dialog.kind === "delete" ? (
                            <div className="tree-dialog-desc">
                                确定删除「{dialog.name}」吗？
                                {dialog.type === "dir" && "目录及其中的所有内容将被一并删除。"}
                                此操作不可撤销。
                            </div>
                        ) : (
                            <input
                                className="tree-dialog-input"
                                autoFocus
                                value={dialogValue}
                                placeholder={
                                    dialog.kind === "create-dir" ? "文件夹名称" : "文件名称"
                                }
                                onChange={(e) => setDialogValue(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") actions.submitDialog();
                                    if (e.key === "Escape") actions.closeDialog();
                                }}
                            />
                        )}
                        {dialogError && (
                            <div className="tree-dialog-error">{dialogError}</div>
                        )}
                        <div className="tree-dialog-actions">
                            <button onClick={actions.closeDialog} disabled={busy}>
                                取消
                            </button>
                            <button
                                className={dialog.kind === "delete" ? "danger" : "primary"}
                                onClick={actions.submitDialog}
                                disabled={busy}
                            >
                                {busy
                                    ? "处理中..."
                                    : dialog.kind === "delete"
                                        ? "删除"
                                        : "确定"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function RootNode({
                      root,
                      expanded,
                      setExpanded,
                      gitStatus,
                      dirStatus,
                      actions,
                  }) {
    const isOpen = expanded[root.id] !== false;
    return (
        <div className="tree-node">
            <div
                className="tree-label root-label"
                onClick={() => setExpanded((e) => ({...e, [root.id]: !isOpen}))}
                onContextMenu={(e) =>
                    actions.openMenu(e, {
                        rootId: root.id,
                        relPath: "",
                        name: root.name,
                        type: "dir",
                        isRoot: true,
                        readOnly: !!root.readOnly,
                    })
                }
            >
                <span className="arrow">{isOpen ? "▾" : "▸"}</span>
                <span className="root-name">{root.name}</span>
                {root.readOnly && <span className="badge">只读</span>}
            </div>
            {isOpen && (
                <DirChildren
                    rootId={root.id}
                    relPath=""
                    expanded={expanded}
                    setExpanded={setExpanded}
                    gitStatus={gitStatus}
                    dirStatus={dirStatus}
                    actions={actions}
                    depth={1}
                />
            )}
        </div>
    );
}

function DirChildren({
                         rootId,
                         relPath,
                         expanded,
                         setExpanded,
                         gitStatus,
                         dirStatus,
                         actions,
                         depth,
                     }) {
    const loadDir = useWorkspaceStore((s) => s.loadDir);
    const treeCache = useWorkspaceStore((s) => s.treeCache);
    const treeVersion = useWorkspaceStore((s) => s.treeVersion);
    const key = rootId + ":" + relPath;
    const items = treeCache[key];
    const [visibleCount, setVisibleCount] = useState(FILE_TREE_PAGE_SIZE);

    useEffect(() => {
        setVisibleCount(FILE_TREE_PAGE_SIZE);
    }, [key, treeVersion]);

    useEffect(() => {
        if (!items) {
            loadDir(rootId, relPath).catch((e) =>
                console.warn("[FileTree] 操作失败：", e),
            );
        }
    }, [key, treeVersion]);

    if (!items) {
        return (
            <div className="loading" style={{paddingLeft: depth * 12 + 16}}>
                加载中...
            </div>
        );
    }

    const {shown, remaining} = pageItems(items, visibleCount);
    return (
        <>
            {shown.map((item) => (
                <TreeNode
                    key={item.name}
                    rootId={rootId}
                    relPath={relPath}
                    item={item}
                    expanded={expanded}
                    setExpanded={setExpanded}
                    gitStatus={gitStatus}
                    dirStatus={dirStatus}
                    actions={actions}
                    depth={depth}
                />
            ))}
            {remaining > 0 && (
                <button
                    className="tree-more"
                    style={{paddingLeft: depth * 12 + 8}}
                    onClick={() => setVisibleCount((n) => n + FILE_TREE_PAGE_SIZE)}
                >
                    显示更多（剩余 {remaining} 项）
                </button>
            )}
        </>
    );
}

function TreeNode({
                      rootId,
                      relPath,
                      item,
                      expanded,
                      setExpanded,
                      gitStatus,
                      dirStatus,
                      actions,
                      depth,
                  }) {
    const fullPath = relPath ? relPath + "/" + item.name : item.name;
    const status =
        item.type === "dir" ? dirStatus[fullPath] || "" : gitStatus[fullPath] || "";
    const key = rootId + ":" + fullPath;
    const isOpen = expanded[key];
    const openFile = useEditorStore((s) => s.openFile);
    const activeKey = useEditorStore((s) => s.activeKey);
    const attachFile = useAIStore((s) => s.attachFile);
    const setPanelTab = useAIStore((s) => s.setPanelTab);
    const readOnly = useWorkspaceStore(
        (s) => !!s.roots.find((r) => r.id === rootId)?.readOnly,
    );
    const target = {
        rootId,
        relPath: fullPath,
        name: item.name,
        type: item.type,
        isRoot: false,
        readOnly,
    };

    if (item.type === "dir") {
        return (
            <div className="tree-node">
                <div
                    className={"tree-label" + (status ? " git-" + status : "")}
                    style={{paddingLeft: depth * 12 + 8}}
                    onClick={() => setExpanded((e) => ({...e, [key]: !isOpen}))}
                    onContextMenu={(e) => actions.openMenu(e, target)}
                >
                    <span className="arrow">{isOpen ? "▾" : "▸"}</span>
                    <span className="icon">📁</span>
                    <span>{item.name}</span>
                    {status && (
                        <span className={"git-badge git-" + status}>
              {GIT_LABELS[status]}
            </span>
                    )}
                </div>
                {isOpen && (
                    <DirChildren
                        rootId={rootId}
                        relPath={fullPath}
                        expanded={expanded}
                        setExpanded={setExpanded}
                        gitStatus={gitStatus}
                        dirStatus={dirStatus}
                        actions={actions}
                        depth={depth + 1}
                    />
                )}
            </div>
        );
    }

    return (
        <div
            className={
                "tree-label file-label" +
                (activeKey === key ? " active" : "") +
                (status ? " git-" + status : "")
            }
            style={{paddingLeft: depth * 12 + 8}}
            onClick={() =>
                openFile(rootId, fullPath).catch((e) =>
                    console.warn("[FileTree] 操作失败：", e),
                )
            }
            onDoubleClick={() => {
                openFile(rootId, fullPath).catch((e) =>
                    console.warn("[FileTree] 操作失败：", e),
                );
                attachFile({key, rootId, path: fullPath, name: item.name});
                setPanelTab("chat");
            }}
            onContextMenu={(e) => actions.openMenu(e, target)}
            title="单击打开，双击添加到 AI 对话，右键更多操作"
        >
            <span className="icon">📄</span>
            <span>{item.name}</span>
            {status && (
                <span className={"git-badge git-" + status}>{GIT_LABELS[status]}</span>
            )}
        </div>
    );
}
