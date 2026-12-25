"""LatchScribe's local, trusted review interface. No network or mail client."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys
import tkinter as tk
from tkinter import font, messagebox, ttk
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MAC = sys.platform == "darwin"
DEFAULT = (Path.home() / ("Library/Application Support/LatchScribe" if MAC
                          else ".local/share/latchscribe") / "desk.db")
INK, MUTED, TEAL, SEA = "#142F39", "#4E6570", "#08675E", "#DDF3EF"
PAPER, WASH, LINE, RED = "#FFFFFF", "#F3F7F7", "#D7E3E4", "#A43235"


def label(parent, text="", *, size=13, bold=False, color=INK, **kw):
    family = font.nametofont("TkDefaultFont").actual("family")
    return tk.Label(parent, text=text, font=(family, size, "bold" if bold else "normal"),
                    fg=color, bg=parent["bg"], anchor="w", padx=0, pady=0, **kw)


def button(parent, text, command, style="Plain"):
    return ttk.Button(parent, text=text, command=command, style=style + ".TButton")


def table(parent, columns, select):
    holder = tk.Frame(parent, bg=PAPER)
    holder.pack(fill="both", expand=True)
    tree = ttk.Treeview(holder, columns=[c[0] for c in columns], show="headings",
                        selectmode="browse", height=5)
    for key, name, width, stretch in columns:
        tree.heading(key, text=name, anchor="w")
        tree.column(key, width=width, minwidth=width, stretch=stretch)
    bar = ttk.Scrollbar(holder, command=tree.yview, orient="vertical")
    tree.configure(yscrollcommand=bar.set)
    bar.pack(side="right", fill="y")
    tree.pack(side="left", fill="both", expand=True)
    tree.bind("<<TreeviewSelect>>", lambda _e: select(tree.selection()[0])
              if tree.selection() else None)
    return tree


def configure_theme(root):
    style = ttk.Style(root)
    style.theme_use("clam")
    family = font.nametofont("TkDefaultFont").actual("family")
    style.configure(".", font=(family, 13), background=PAPER, foreground=INK)
    for name, bg, hover, fg, border in (
        ("Plain", PAPER, WASH, INK, LINE),
        ("Accent", TEAL, "#07544E", PAPER, TEAL),
        ("Danger", PAPER, "#FFF2F1", RED, "#E4BABA"),
    ):
        selector = name + ".TButton"
        style.configure(selector, font=(family, 13, "bold"), padding=(11, 8),
                        background=bg, foreground=fg, bordercolor=border,
                        lightcolor=bg, darkcolor=bg, focuscolor=fg)
        style.map(selector, background=[("active", hover), ("disabled", WASH)],
                  foreground=[("disabled", MUTED)], bordercolor=[("focus", TEAL)])
    style.configure("TNotebook", background=WASH, borderwidth=0, tabmargins=0)
    style.configure("TNotebook.Tab", font=(family, 13, "bold"), padding=(18, 10),
                    background=WASH, foreground=MUTED, borderwidth=0)
    style.map("TNotebook.Tab", background=[("selected", PAPER)],
              foreground=[("selected", TEAL)])
    style.configure("Treeview", rowheight=35, background=PAPER, fieldbackground=PAPER,
                    borderwidth=0, font=(family, 13))
    style.map("Treeview", background=[("selected", SEA)], foreground=[("selected", TEAL)])
    style.configure("Treeview.Heading", background=WASH, foreground=MUTED,
                    font=(family, 12, "bold"), padding=(6, 6), relief="flat")
    style.configure("Vertical.TScrollbar", troughcolor=PAPER, background=LINE,
                    bordercolor=PAPER, arrowcolor=MUTED)


class DraftPane(tk.Frame):
    """A persistent composition buffer or a read-only view of one saved draft."""

    def __init__(self, parent, desk, mode):
        super().__init__(parent, bg=PAPER, padx=24, pady=22)
        self.desk, self.mode, self.item = desk, mode, None
        editing = mode == "compose"
        self.title = label(self, "New draft", size=21, bold=True)
        self.title.pack(fill="x")
        self.note = label(self, "One unit per saved draft. Text stays in this local database.",
                          size=12, color=MUTED)
        self.note.pack(fill="x", pady=(4, 12))
        for field in ("Subject", "Body"):
            row = tk.Frame(self, bg=PAPER)
            row.pack(fill="x", pady=(6, 6))
            label(row, field, bold=True).pack(side="left")
            if not editing:
                button(row, "Copy " + field.lower(),
                       lambda f=field: self.copy(f)).pack(side="right")
            edge = tk.Frame(self, bg=LINE, padx=1, pady=1)
            edge.pack(fill="both" if field == "Body" else "x", expand=field == "Body",
                      pady=(0, 6))
            opts = dict(bg=PAPER, fg=INK, font="TkTextFont", insertbackground=TEAL,
                        highlightthickness=0, relief="flat", borderwidth=0,
                        selectbackground=SEA, selectforeground=INK)
            if field == "Subject":
                self.subject = tk.StringVar()
                entry = tk.Entry(edge, textvariable=self.subject, readonlybackground=PAPER,
                                 state="normal" if editing else "readonly", **opts)
                entry.pack(fill="x", ipady=9, ipadx=8)
                self.entry = entry
            else:
                self.body = tk.Text(edge, wrap="word", undo=editing, height=4, width=24,
                                    padx=10, pady=9, spacing3=3, **opts)
                bar = ttk.Scrollbar(edge, command=self.body.yview, orient="vertical")
                self.body.configure(yscrollcommand=bar.set)
                bar.pack(side="right", fill="y")
                self.body.pack(side="left", fill="both", expand=True)
                if not editing:
                    self.body.configure(state="disabled")
        foot = tk.Frame(self, bg=PAPER)
        foot.pack(fill="x", pady=(10, 0))
        if editing:
            button(foot, "Clear", desk.clear).pack(side="left")
            button(foot, "Save draft", desk.save, "Accent").pack(side="right")
        elif mode == "review":
            self.action = button(foot, "Request deletion", desk.request, "Danger")
            self.action.pack(side="right")
        else:
            button(foot, "Approve deletion…", desk.approve, "Danger").pack(side="right")

    def text(self):
        return self.subject.get(), self.body.get("1.0", "end-1c")

    def copy(self, field):
        value = self.text()[0 if field == "Subject" else 1]
        self.clipboard_clear()
        self.clipboard_append(value)
        self.desk.say(field + " copied to the system clipboard.")

    def show(self, item, record):
        self.item = item
        self.title.configure(text="Review " + record["target"] if self.mode == "review"
                             else "Delete " + record["target"] + "?")
        self.subject.set(record["subject"])
        self.entry.xview_moveto(0)
        self.body.configure(state="normal")
        self.body.delete("1.0", "end")
        self.body.insert("1.0", record["body"])
        self.body.configure(state="disabled")
        self.body.yview_moveto(0)
        if self.mode == "approval":
            self.note.configure(text="Pending request  ·  " + item)
        else:
            self.note.configure(text="Read only. Copy the text for manual review.")
            self.action.configure(text="Review deletion…" if self.desk.pending_for(item)
                                  else "Request deletion")


class Desk:
    def __init__(self, root, store):
        self.root, self.store = root, store
        self.attempt = None
        self.delete_keys = {}
        self.pending, self.events = {}, {}
        root.title("LatchScribe")
        root.configure(bg=WASH)
        root.geometry("1090x740")
        root.minsize(910, 620)
        configure_theme(root)

        banner = tk.Frame(root, bg=INK, padx=24, pady=16)
        banner.pack(fill="x")
        mark = tk.Canvas(banner, width=37, height=37, highlightthickness=0, bg=INK)
        mark.pack(side="left", padx=(0, 12))
        mark.create_rectangle(2, 2, 32, 34, fill="#1F5055", outline="#98DFD1", width=2)
        for y, end in ((10, 25), (16, 20)):
            mark.create_line(9, y, end, y, fill=PAPER, width=2)
        mark.create_line(10, 24, 14, 28, 24, 20, fill="#98DFD1", width=3)
        label(banner, "LatchScribe", size=22, bold=True, color=PAPER).pack(side="left")
        label(banner, "Local draft review", color="#B4CED2").pack(side="left", padx=16)
        self.budget = label(banner, color="#A3EAD8", bold=True)
        self.budget.pack(side="right")
        footer = tk.Frame(root, bg=WASH, padx=22, pady=12)
        footer.pack(side="bottom", fill="x")
        button(footer, "Refresh", self.reload).pack(side="right")
        self.status = label(footer, "Local only. This desk cannot send email.", color=MUTED)
        self.status.pack(side="left", fill="x", expand=True)
        self.tabs = ttk.Notebook(root)
        self.tabs.pack(fill="both", expand=True, padx=18, pady=(14, 0))
        self.drafts, self.approvals, self.log = [tk.Frame(self.tabs, bg=PAPER) for _ in range(3)]
        for pane, title in ((self.drafts, "Drafts"), (self.approvals, "Approvals"),
                            (self.log, "Decision log")):
            self.tabs.add(pane, text=title)

        def sidebar(page, title):
            rail = tk.Frame(page, bg=PAPER, width=305, padx=16, pady=22)
            rail.pack(side="left", fill="y")
            rail.pack_propagate(False)
            tk.Frame(page, bg=LINE, width=1).pack(side="left", fill="y")
            label(rail, title, bold=True, size=16).pack(fill="x", pady=(0, 14))
            return rail

        rail = sidebar(self.drafts, "Saved drafts")
        button(rail, "Compose", self.compose, "Accent").pack(fill="x", pady=(0, 14))
        cols = [("id", "ID", 66, False), ("subject", "Subject", 100, True)]
        self.saved = table(rail, cols, self.show_draft)
        self.editor = DraftPane(self.drafts, self, "compose")
        self.review = DraftPane(self.drafts, self, "review")
        rail = sidebar(self.approvals, "Deletion requests")
        self.queue = table(rail, cols, self.show_approval)
        self.empty = label(self.approvals, size=15, color=MUTED)
        self.approval = DraftPane(self.approvals, self, "approval")
        self.log.configure(padx=20, pady=18)
        label(self.log, "Latest decisions", bold=True, size=17).pack(fill="x", pady=(0, 10))
        self.detail = label(self.log, color=MUTED, size=12)
        self.detail.pack(side="bottom", fill="x", pady=(12, 0))
        self.history = table(self.log, [
            ("seq", "#", 55, False), ("agent", "Agent", 95, True),
            ("action", "Action", 122, True), ("target", "Target", 80, True),
            ("decision", "Decision", 121, True), ("outcome", "Outcome", 160, True),
            ("spent", "Before", 88, True)], self.show_event)
        self.history.tag_configure("deny", foreground=RED)
        self.history.tag_configure("allow", foreground=TEAL)
        self.history.tag_configure("pending", foreground="#885319")
        root.protocol("WM_DELETE_WINDOW", self.quit)
        if MAC:
            root.createcommand("tk::mac::Quit", self.quit)
        for key, command in (("s", self.save), ("n", self.compose), ("r", self.reload)):
            root.bind("<" + ("Command" if MAC else "Control") + "-" + key + ">",
                      lambda event, action=command: action())
        self.refresh()
        self.compose()

    def say(self, message, error=False):
        self.status.configure(text=message, fg=RED if error else MUTED)

    def pending_for(self, target):
        return next((key for key, value in self.pending.items() if value == target), None)

    def refresh(self):
        state = self.store.status()
        used, total = state["spent"], state["limit"]
        self.budget.configure(text=f"{used} / {total} units used")
        self.pending = {p["key"]: p["target"] for p in state["pending"]}
        self.tabs.tab(self.approvals, text=f"Approvals ({len(self.pending)})")
        subjects = {d["target"]: d["subject"] for d in state["drafts"]}
        self.saved.delete(*self.saved.get_children())
        self.queue.delete(*self.queue.get_children())
        for target, subject in reversed(list(subjects.items())):
            self.saved.insert("", "end", iid=target, values=(target, subject))
        for key, target in self.pending.items():
            self.queue.insert("", "end", iid=key, values=(target, subjects.get(target, "Missing")))
        if self.review.item in subjects:
            self.saved.selection_set(self.review.item)
            self.review.action.configure(text="Review deletion…" if self.pending_for(self.review.item)
                                         else "Request deletion")
        elif self.review.item:
            self.compose()
        if self.approval.item in self.pending:
            self.queue.selection_set(self.approval.item)
        else:
            self.clear_approval()
        self.update_log(state)

    def update_log(self, state):
        self.events = {str(e["seq"]): e for e in state["events"]}
        self.history.delete(*self.history.get_children())
        for seq, event in reversed(list(self.events.items())):
            self.history.insert("", "end", iid=seq, tags=(event["decision"],), values=(
                seq, event["agent"], event["action"], event["target"], event["decision"],
                event["outcome"], f"{event['spent']} / {event['limit']}"))
        self.detail.configure(text="Select a row for the reason and request key. Up to 100 recent decisions.")

    def show_event(self, seq):
        event = self.events[seq]
        self.detail.configure(text=f"Reason   {event['reason']}     ·     Key   {event['key']}")

    def reload(self):
        self.refresh()
        self.say("Drafts, approvals and decisions refreshed.")

    def compose(self):
        self.tabs.select(self.drafts)
        self.review.item = None
        self.saved.selection_remove(*self.saved.selection())
        self.review.pack_forget()
        self.editor.pack(fill="both", expand=True)
        self.editor.entry.focus_set()

    def clear(self, confirm=True):
        if confirm and any(self.editor.text()) and not self.confirm("Clear the unsaved text?"):
            return
        self.attempt = None
        self.editor.subject.set("")
        self.editor.body.delete("1.0", "end")
        self.editor.body.edit_reset()

    def save(self):
        if self.tabs.select() != str(self.drafts) or self.review.item:
            return
        subject, body = self.editor.text()
        if not subject.strip() or len(subject) > 160 or any(c in subject for c in "\r\n\x00"):
            return self.say("Enter a single-line subject of 1 to 160 characters.", True)
        if not body.strip() or len(body) > 20000 or "\x00" in body:
            return self.say("Enter a body of 1 to 20,000 characters.", True)
        if not self.attempt or self.attempt[:2] != (subject, body):
            self.attempt = (subject, body, uuid4().hex)
        result = self.store.invoke("writer", "draft.create", self.attempt[2],
                                   subject=subject, body=body)
        self.refresh()
        if result["outcome"] not in ("created", "reused"):
            return self.explain(result)
        target = result["target"]
        if not self.saved.exists(target):
            return self.say("That draft was already deleted. Your text is still in the editor.", True)
        self.clear(confirm=False)
        self.saved.selection_set(target)
        self.saved.see(target)
        self.say(f"Saved {target} locally. No email was sent.")

    def show_draft(self, target):
        if target != self.review.item:
            self.read(target, target, self.review)

    def clear_approval(self):
        self.approval.item = None
        self.approval.pack_forget()
        self.empty.configure(text="Select a request to review it." if self.pending
                             else "No deletion requests are waiting.")
        self.empty.pack(side="left", padx=28)

    def show_approval(self, key):
        if key != self.approval.item:
            self.read(key, self.pending[key], self.approval)

    def read(self, item, target, view):
        if view is self.review:
            self.review.item = None
            self.review.pack_forget()
            self.editor.pack(fill="both", expand=True)
        else:
            self.clear_approval()
        result = self.store.invoke("reviewer", "draft.read", uuid4().hex, target=target)
        self.update_log(self.store.status())
        if result["outcome"] != "read" or result["target"] != target:
            return self.explain(result)
        view.show(item, result)
        (self.editor if view is self.review else self.empty).pack_forget()
        view.pack(fill="both", expand=True)

    def request(self):
        target = self.review.item
        key = self.pending_for(target)
        if not key:
            key = self.delete_keys.setdefault(target, uuid4().hex)
            result = self.store.invoke("writer", "draft.delete", key, target=target)
            self.refresh()
            if result["decision"] != "pending" or self.pending.get(key) != target:
                return self.explain(result)
        self.tabs.select(self.approvals)
        self.queue.selection_set(key)
        self.queue.see(key)
        self.say("Deletion pending. The draft is still saved.")

    def approve(self):
        key = self.approval.item
        target = self.pending.get(key)
        if not target or self.queue.selection() != (key,):
            return self.say("Select a current deletion request.", True)
        subject = self.approval.subject.get()
        if not self.confirm(f"Delete {target} from the local draft list?",
                            f"{subject}\n\nOnly this request will be approved. "
                            "This cannot be undone in the desk."):
            return
        result = self.store.approve(key, target)
        self.refresh()
        if result["outcome"] == "deleted":
            self.say(f"Deleted {target}. Its creation unit stays spent.")
        else:
            self.explain(result)

    def explain(self, result):
        reason = result["reason"].replace("_", " ")
        if result["outcome"] == "missing":
            reason = "draft missing"
        self.say(f"{result['decision'].capitalize()}  ·  {reason}. Refresh to check current state.", True)

    def confirm(self, message, detail=""):
        return messagebox.askyesno("LatchScribe", message, detail=detail, parent=self.root,
                                   icon="warning", default="no")

    def quit(self):
        if any(self.editor.text()) and not self.confirm("Discard unsaved text and quit?"):
            return
        self.root.destroy()


def main():
    parser = argparse.ArgumentParser(description="Review local LatchScribe drafts.")
    parser.add_argument("--db", type=Path, default=DEFAULT, help="local SQLite database")
    args = parser.parse_args()
    os.umask(0o077)
    sys.path.insert(0, str(HERE))
    from latch import Store

    root = tk.Tk()
    root.withdraw()

    def on_error(_kind, error, _trace):
        messagebox.showerror("LatchScribe", "Could not complete this action.",
                             detail=f"{error}\n\nRefresh to verify the result before retrying.",
                             parent=root)

    root.report_callback_exception = on_error
    try:
        path = args.db.expanduser()
        binary = HERE / "policy" / "policy"
        if not binary.is_file() or not os.access(binary, os.X_OK):
            raise RuntimeError("Build the Blood policy first. See DESK.md.")
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if path == DEFAULT and (path.parent.is_symlink() or path.parent.stat().st_mode & 0o077):
            raise RuntimeError(f"The database folder must be private (0700). Check {path.parent}.")
        store = Store(path) if path.exists() else Store(path, limit=25)
        Desk(root, store)
    except Exception as error:
        messagebox.showerror("LatchScribe", "The local desk could not open.",
                             detail=str(error), parent=root)
        root.destroy()
        return 1
    root.deiconify()
    root.mainloop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
