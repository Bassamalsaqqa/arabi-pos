# Documentation Map

The active production documents are intentionally small:

- `PRODUCTION_READINESS.md`: current capability and risk assessment.
- `PRODUCTION_CHECKLIST.md`: release gates and pass/block status.
- `NEXT_SESSION.md`: exact handoff and next actions.
- `UI_BILINGUAL_ACCEPTANCE.md`: Arabic/English, RTL/LTR and device checklist.
- `HOSTINGER_QUICK_UPDATE.md`: routine deployment procedure.
- `HOSTINGER_DEPLOYMENT.md`: detailed hosting and recovery procedure.
- `API_CONTRACT.md`: frontend/backend resource contract.

Domain documents such as `STORE_CREDIT.md`, `PURCHASE_ORDERS.md`, and
`RETURN_EXCHANGE_WORKFLOW.md` explain implemented workflows. Dated production
validation files are immutable evidence. Planning, benchmark, gap-analysis and
backend-draft files are historical references and do not override the active
readiness documents above.

Never place credentials, tokens, production `.env` content, or customer data in
project documentation.
