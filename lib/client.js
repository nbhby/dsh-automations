window.__ModuleLoader__.load({
	id: "@dsh-external/dsh-automations",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		//#region automations.module.css
		const css = ".am_wrap{box-sizing:border-box;display:flex;flex-direction:column;gap:14px;padding:2px 4px;font-size:13px;color:var(--dsw-alias-label-primary,#e4e4e7)}.am_card{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#3f3f46);border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:8px}.am_h{font-weight:600;font-size:13px;margin:0}.am_hint{font-size:11px;opacity:.6;line-height:16px}.am_row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.am_lbl{font-size:12px;opacity:.75;min-width:64px;flex:none}.am_in{box-sizing:border-box;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1,#3f3f46);border-radius:6px;color:inherit;padding:5px 8px;font-size:12px;min-width:140px;flex:1}.am_ta{box-sizing:border-box;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1,#3f3f46);border-radius:6px;color:inherit;padding:5px 8px;font-size:12px;width:100%;min-height:72px;resize:vertical;font-family:inherit}.am_btn{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;color:inherit;padding:4px 10px;font-size:12px;cursor:pointer;flex:none}.am_btn:hover{filter:brightness(1.15)}.am_btn_primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff}.am_btn_danger{background:transparent;border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}.am_badge{font-size:11px;padding:1px 8px;border-radius:99px;border:1px solid var(--dsw-alias-border-l1,#3f3f46);flex:none}.am_badge_ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}.am_badge_bad{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}.am_badge_run{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}.am_badge_dim{opacity:.55}.am_meta{font-size:11px;opacity:.6}.am_sum{font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:110px;overflow:auto;opacity:.85}.am_notice{font-size:12px;color:var(--dsw-alias-state-warn-primary)}.am_rule{border:1px solid var(--dsw-alias-border-l1,#3f3f46);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:6px}.am_run{display:flex;flex-direction:column;gap:2px;padding:4px 0;border-bottom:1px dashed var(--dsw-alias-border-l1,#2f2f35)}.am_sel{box-sizing:border-box;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1,#3f3f46);border-radius:6px;color:inherit;padding:5px 8px;font-size:12px}.am_empty{font-size:12px;opacity:.55;padding:6px 0}";
		const tagId = "@dsh-external/dsh-automations/automations.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@dsh-external/dsh-automations";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		const st = {
			wrap: "am_wrap", card: "am_card", h: "am_h", hint: "am_hint", row: "am_row",
			lbl: "am_lbl", in: "am_in", ta: "am_ta", btn: "am_btn", btnPrimary: "am_btn_primary",
			btnDanger: "am_btn_danger", badge: "am_badge", badgeOk: "am_badge_ok",
			badgeBad: "am_badge_bad", badgeRun: "am_badge_run", badgeDim: "am_badge_dim",
			meta: "am_meta", sum: "am_sum", notice: "am_notice", rule: "am_rule",
			run: "am_run", sel: "am_sel", empty: "am_empty"
		};
		//#endregion
		//#region automations.js
		const h = react.createElement;
		const EVENTS = [
			"issues.opened", "issues.labeled", "issues.closed", "issues.*",
			"pull_request.opened", "pull_request.ready_for_review", "pull_request.closed",
			"issue_comment.created"
		];
		const STATUS = {
			running: "运行中", completed: "完成", empty: "无输出", timeout: "超时",
			failed: "失败", aborted: "中止", error: "出错", "max-tokens": "超长"
		};
		const EMPTY_FORM = {
			name: "", triggerType: "github", event: "issues.opened", label: "", repo: "",
			poll: true, pollIntervalMin: 60, cron: "0 9 * * *", dir: "", include: "*",
			intervalMin: 60, cwd: "", readOnly: false, template: "", report: true, timeoutMinutes: 30
		};
		function api(path, opts) {
			return fetch("/api/automations" + path, opts).then((r) => r.json().catch(() => ({ error: "HTTP " + r.status })));
		}
		function triggerText(rule) {
			const t = rule.trigger;
			let s;
			if (t.type === "cron") s = "cron " + t.cron;
			else if (t.type === "file") s = "file " + t.dir + (t.include && t.include !== "*" ? " [" + t.include + "]" : "") + " 每" + t.intervalMin + "m";
			else {
				s = t.event || "issues.*";
				if (t.repo) s += " @ " + t.repo;
				if (t.label) s += " [label=" + t.label + "]";
				if (t.poll) s += " +轮询" + t.pollIntervalMin + "m";
			}
			if (rule.cwd) s += " ｜cwd:" + rule.cwd;
			return s;
		}
		function fmtTime(ms) {
			if (!ms) return "";
			const d = new Date(ms);
			const p = (n) => String(n).padStart(2, "0");
			return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
		}
		function AutomationsPage() {
			const [state, setState] = react.useState(null);
			const [form, setForm] = react.useState(EMPTY_FORM);
			const [ghForm, setGhForm] = react.useState({ token: "", repo: "" });
			const [notice, setNotice] = react.useState("");
			const [busy, setBusy] = react.useState(false);
			const load = () => {
				api("/state")
					.then((s) => {
						if (!s || typeof s !== "object" || !Array.isArray(s.rules) || !Array.isArray(s.runs)) {
							setNotice("加载失败：" + (s && s.error ? String(s.error) : "接口返回异常（宿主插件未就绪？）"));
							return;
						}
						setState(s);
						setGhForm((f) => ({ ...f, repo: (s.github && s.github.repo) || f.repo }));
					})
					.catch((e) => setNotice("加载失败：" + String((e && e.message) || e)));
			};
			react.useEffect(() => {
				load();
				const iv = setInterval(load, 5000);
				return () => clearInterval(iv);
			}, []);
			const act = (promise, okMsg) => {
				setBusy(true);
				promise
					.then((r) => {
						if (r && r.error) setNotice(String(r.error));
						else setNotice(okMsg || "完成");
						load();
					})
					.catch((e) => setNotice("操作失败：" + String((e && e.message) || e)))
					.finally(() => setBusy(false));
			};
			const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }));
			const setNum = (k) => (ev) => setForm((f) => ({ ...f, [k]: Number(ev.target.value) || 0 }));
			const addRule = () => act(
				api("/rule", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ ...form, triggerType: form.triggerType })
				}),
				"已添加规则"
			);
			const saveGh = () => act(
				api("/github", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ token: ghForm.token, repo: ghForm.repo })
				}),
				"GitHub 配置已保存"
			);
			const toggleRule = (id, enabled) => act(
				api("/rule/" + encodeURIComponent(id) + "/toggle", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ enabled: !enabled })
				})
			);
			const removeRule = (id) => act(
				api("/rule/" + encodeURIComponent(id) + "/remove", { method: "POST" }),
				"已删除规则"
			);
			const runRule = (id) => act(
				api("/rule/" + encodeURIComponent(id) + "/run", { method: "POST" }),
				"已触发，后台执行中"
			);
			const clearRuns = () => act(api("/runs/clear", { method: "POST" }), "运行历史已清空");

			const cards = [];
			// 状态行
			const status = state ? state.status : null;
			cards.push(h("div", { key: "status", className: st.card },
				h("div", { className: st.row },
					h("span", { className: st.badge + (state ? " " + st.badgeOk : " " + st.badgeDim) }, state ? "引擎运行中" : "加载中…"),
					status ? h("span", { className: st.meta }, "webhook " + status.webhookPath + " · tick " + status.tickSeconds + "s · 状态文件 " + status.stateFile) : null,
					h("button", { type: "button", className: st.btn, onClick: load, disabled: busy }, "刷新")
				)
			));
			// GitHub 配置
			cards.push(h("div", { key: "gh", className: st.card },
				h("p", { className: st.h }, "GitHub 配置"),
				h("div", { className: st.row },
					h("span", { className: st.lbl }, "Token"),
					h("input", { type: "password", className: st.in, placeholder: "ghp_…（回写评论/私有仓库需要）", value: ghForm.token, onChange: (e) => setGhForm((f) => ({ ...f, token: e.target.value })) })
				),
				h("div", { className: st.row },
					h("span", { className: st.lbl }, "仓库"),
					h("input", { className: st.in, placeholder: "owner/name（轮询默认仓库）", value: ghForm.repo, onChange: (e) => setGhForm((f) => ({ ...f, repo: e.target.value })) }),
					h("button", { type: "button", className: st.btn + " " + st.btnPrimary, onClick: saveGh, disabled: busy }, "保存")
				),
				h("div", { className: st.hint }, state && state.github && state.github.hasToken ? "已配置 Token（不会回显）" : "未配置 Token：轮询仅限公开仓库，report 回写不可用")
			));
			// 新建规则
			cards.push(h("div", { key: "add", className: st.card },
				h("p", { className: st.h }, "新建自动化规则"),
				h("div", { className: st.row },
					h("span", { className: st.lbl }, "名称"),
					h("input", { className: st.in, placeholder: "规则名称", value: form.name, onChange: set("name") })
				),
				h("div", { className: st.row },
					h("span", { className: st.lbl }, "触发"),
					h("select", { className: st.sel, value: form.triggerType, onChange: set("triggerType") },
						h("option", { value: "github" }, "GitHub 事件"),
						h("option", { value: "cron" }, "定时（cron）"),
						h("option", { value: "file" }, "本地文件变化")
					),
					form.triggerType === "github"
						? h("select", { className: st.sel, value: form.event, onChange: set("event") },
							EVENTS.map((e) => h("option", { key: e, value: e }, e)))
						: form.triggerType === "cron"
							? h("input", { className: st.in, placeholder: "0 9 * * *", value: form.cron, onChange: set("cron") })
							: h("input", { className: st.in, placeholder: "监视目录（绝对路径）", value: form.dir, onChange: set("dir") })
				),
				form.triggerType === "github"
					? h("div", { className: st.row },
						h("span", { className: st.lbl }, "过滤"),
						h("input", { className: st.in, placeholder: "仓库 owner/name（留空全部）", value: form.repo, onChange: set("repo") }),
						h("input", { className: st.in, placeholder: "标签（如 bug）", value: form.label, onChange: set("label") }),
						h("label", { className: st.lbl, style: { minWidth: "auto" } },
							h("input", { type: "checkbox", checked: form.poll, onChange: (e) => setForm((f) => ({ ...f, poll: e.target.checked })) }), " 轮询"),
						form.poll
							? h("input", { className: st.in, style: { flex: 0, width: 90 }, type: "number", min: 1, value: form.pollIntervalMin, onChange: setNum("pollIntervalMin"), title: "轮询间隔（分钟），如 60=每小时、1440=每天一次" })
							: null,
						form.poll ? h("span", { className: st.meta }, "间隔（分钟，1440=一天一次）") : null
					)
					: form.triggerType === "file"
						? h("div", { className: st.row },
							h("span", { className: st.lbl }, "文件"),
							h("input", { className: st.in, placeholder: "文件名模式，如 *.md（* 通配，逗号分隔）", value: form.include, onChange: set("include") }),
							h("input", { className: st.in, style: { flex: 0, width: 80 }, type: "number", min: 1, value: form.intervalMin, onChange: setNum("intervalMin") }),
							h("span", { className: st.meta }, "间隔（分钟）")
						)
						: null,
				h("div", { className: st.row },
					h("span", { className: st.lbl }, "工作目录"),
					h("input", { className: st.in, placeholder: "可选：任务在哪个目录执行（匹配该工作区的会话）", value: form.cwd, onChange: set("cwd") }),
					h("input", { className: st.in, style: { flex: 0, width: 90 }, type: "number", min: 1, max: 600, value: form.timeoutMinutes, onChange: setNum("timeoutMinutes") }),
					h("span", { className: st.meta }, "超时（分钟）"),
					h("label", { className: st.lbl, style: { minWidth: "auto" } },
						h("input", { type: "checkbox", checked: form.readOnly, onChange: (e) => setForm((f) => ({ ...f, readOnly: e.target.checked })) }), " 只读"),
					h("label", { className: st.lbl, style: { minWidth: "auto" } },
						h("input", { type: "checkbox", checked: form.report, onChange: (e) => setForm((f) => ({ ...f, report: e.target.checked })) }), " 回写 GitHub 评论")
				),
				h("textarea", { className: st.ta, placeholder: "任务提示词模板：可用 {{repo}} {{number}} {{title}} {{body}} {{labels}} {{actor}} {{htmlUrl}} {{dir}} {{changes}} {{changeCount}} {{cwd}} {{now}} {{date}} {{time}}", value: form.template, onChange: set("template") }),
				h("div", { className: st.row },
					h("button", { type: "button", className: st.btn + " " + st.btnPrimary, onClick: addRule, disabled: busy }, "添加规则")
				)
			));
			// 规则列表
			const rules = state && Array.isArray(state.rules) ? state.rules : [];
			cards.push(h("div", { key: "rules", className: st.card },
				h("p", { className: st.h }, "规则（" + rules.length + "）"),
				rules.length === 0
					? h("div", { className: st.empty }, "暂无规则")
					: rules.map((rule) => h("div", { key: rule.id, className: st.rule },
						h("div", { className: st.row },
							h("span", { className: st.badge + (rule.enabled ? " " + st.badgeOk : " " + st.badgeDim) }, rule.enabled ? "启用" : "停用"),
							h("span", { style: { fontWeight: 600 } }, rule.name),
							h("span", { className: st.meta, style: { flex: 1, minWidth: 120 } }, triggerText(rule))
						),
						h("div", { className: st.row },
							h("button", { type: "button", className: st.btn, onClick: () => toggleRule(rule.id, rule.enabled), disabled: busy }, rule.enabled ? "停用" : "启用"),
							h("button", { type: "button", className: st.btn, onClick: () => runRule(rule.id), disabled: busy }, "立即运行"),
							h("button", { type: "button", className: st.btn + " " + st.btnDanger, onClick: () => removeRule(rule.id), disabled: busy }, "删除"),
							rule.readOnly ? h("span", { className: st.meta }, "只读") : null,
							rule.report ? h("span", { className: st.meta }, "回写评论") : null
						)
					))
			));
			// 运行历史
			const runs = state && Array.isArray(state.runs) ? state.runs : [];
			cards.push(h("div", { key: "runs", className: st.card },
				h("div", { className: st.row },
					h("p", { className: st.h, style: { flex: 1 } }, "运行历史（" + runs.length + "）"),
					h("button", { type: "button", className: st.btn, onClick: clearRuns, disabled: busy }, "清空")
				),
				runs.length === 0
					? h("div", { className: st.empty }, "暂无运行记录")
					: runs.slice(0, 30).map((run) => h("div", { key: run.id, className: st.run },
						h("div", { className: st.row },
							h("span", { className: st.badge + (run.status === "completed" ? " " + st.badgeOk : run.status === "running" ? " " + st.badgeRun : " " + st.badgeBad) }, STATUS[run.status] || run.status),
							h("span", { style: { fontWeight: 600 } }, run.ruleName),
							h("span", { className: st.meta, style: { flex: 1 } }, run.trigger)
						),
						h("div", { className: st.meta }, fmtTime(run.startedAt) + (run.finishedAt ? " → " + fmtTime(run.finishedAt) : "") + (run.childId ? " · " + run.childId : "") + (run.reported ? " · 已回写" : "")),
						run.summary ? h("div", { className: st.sum }, run.summary) : null,
						run.error ? h("div", { className: st.notice }, run.error) : null
					))
			));
			if (notice) cards.push(h("div", { key: "notice", className: st.notice }, notice));
			return h("div", { className: st.wrap, "data-automations": "" }, ...cards);
		}
		//#endregion
		//#region index.js
		const inject = ["slots"];
		function apply(ctx) {
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "automations",
				order: 30,
				label: () => "自动化"
			}, AutomationsPage));
		}
		//#endregion
		exports.AutomationsPage = AutomationsPage;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});