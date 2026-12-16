/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Entry, LoginRisk } from "../../hooks/useVault";
import { acceptRisks } from "../../vault/risk-acceptance";
import { acceptRiskAction } from "./accept-risk";

const h = vi.hoisted(() => ({
	setEntriesAcceptedRisks: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock("../../hooks/useVault", () => ({
	useVault: () => ({ setEntriesAcceptedRisks: h.setEntriesAcceptedRisks }),
}));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const login = (id: string, password: string, over: object = {}) =>
	({ id, type: "login", name: id, urls: [], username: "u", password, ...over }) as Entry;

function show(entries: Entry[], risks: Record<string, LoginRisk[]>, onDone = () => {}) {
	const Dialog = acceptRiskAction.Dialog;
	render(
		<I18nProvider i18n={i18n}>
			<Dialog
				open
				onClose={() => {}}
				onDone={onDone}
				ids={entries.map((e) => e.id)}
				entries={entries}
				hiddenCount={0}
				context={{ vaultCount: 1, risksOf: (id) => risks[id] ?? [] }}
			/>
		</I18nProvider>,
	);
}

describe("the Accept risk dialog", () => {
	it("counts and accepts only the logins with a warning not yet accepted", async () => {
		const onDone = vi.fn();
		const done = login("c", "0000", {
			riskAccepted: acceptRisks({ password: "0000" }, ["weak"], 1),
		});
		const note = { id: "n", type: "note", name: "n" } as Entry;
		show(
			[login("a", "1234"), login("b", "hunter2"), login("s", "strong"), done, note],
			{ a: ["breached", "weak"], b: ["reused"], c: ["weak"], s: [] },
			onDone,
		);
		expect(screen.getByText("Accept risk for 2 logins?")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Accept risk" }));
		await waitFor(() => expect(onDone).toHaveBeenCalled());
		expect(h.setEntriesAcceptedRisks).toHaveBeenCalledWith([
			{ id: "a", password: "1234", kinds: ["breached", "weak"] },
			{ id: "b", password: "hunter2", kinds: ["reused"] },
		]);
	});

	it("adds a new warning to one already partly accepted", async () => {
		const partly = login("a", "1234", {
			riskAccepted: acceptRisks({ password: "1234" }, ["weak"], 1),
		});
		show([partly], { a: ["breached", "weak"] });
		expect(screen.getByText("Accept risk for 1 login?")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Accept risk" }));
		await waitFor(() =>
			expect(h.setEntriesAcceptedRisks).toHaveBeenCalledWith([
				{ id: "a", password: "1234", kinds: ["breached", "weak"] },
			]),
		);
	});
});
