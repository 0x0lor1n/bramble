import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { type Entry, type RiskDecision, useVault } from "../../hooks/useVault";
import { openRisks } from "../../vault/risk-acceptance";
import { ConfirmDialog } from "../components/ui/confirm-dialog";
import type { BulkAction, BulkActionContext, BulkActionDialogProps } from "./types";

/**
 * What accepting would record: each selected login with a warning not yet accepted, accepting
 * every warning it has now, as its own Accept risk would. See docs/accept-risk.md.
 */
function riskDecisions(entries: Entry[], ctx: BulkActionContext): RiskDecision[] {
	return entries.flatMap((e) => {
		if (e.type !== "login") return [];
		const kinds = [...(ctx.risksOf?.(e.id) ?? [])];
		return openRisks(e, kinds).length > 0 ? [{ id: e.id, password: e.password, kinds }] : [];
	});
}

function AcceptRiskDialog({ open, onClose, onDone, entries, context }: BulkActionDialogProps) {
	const { setEntriesAcceptedRisks } = useVault();
	// Taken when the dialog opens, so the count shown is what Accept risk writes.
	const [decisions] = useState(() => riskDecisions(entries, context));
	return (
		<ConfirmDialog
			open={open}
			onClose={onClose}
			title={
				<Plural
					value={decisions.length}
					one="Accept risk for # login?"
					other="Accept risk for # logins?"
				/>
			}
			confirmLabel={<Trans>Accept risk</Trans>}
			busyLabel={<Trans>Accepting…</Trans>}
			onConfirm={async () => {
				await setEntriesAcceptedRisks(decisions);
				onDone();
			}}
		>
			<p className="text-sm text-muted-foreground">
				<Trans>They no longer count as at risk.</Trans>
			</p>
		</ConfirmDialog>
	);
}

export const acceptRiskAction: BulkAction = {
	id: "accept-risk",
	get label() {
		return i18n._(msg`Accept risk`);
	},
	icon: ShieldCheck,
	isEnabled: (entries, ctx) => riskDecisions(entries, ctx).length > 0,
	Dialog: AcceptRiskDialog,
};
