# 0007. The API is a modular monolith

- Status: accepted
- Date: 2026-10-25

## Context

The API carries every business rule of a product forked from this
repository, and grows one capability at a time. A capability's tables, its
SQL, its rules and its routes change together; code that reaches into
another capability's tables couples them for good. The product ships as one
API image, one worker started from the same image, and one PostgreSQL
database.

## Decision

A modular monolith. Each capability is a module, a folder that owns its
tables, its SQL (one file per module reaches the database client), its
rules and its routes. Another module is reached through its public entry
point, which exports no table; only the composition roots — the
application, the worker, the schema barrel — reach inside a module. The
import registry ([0019](0019-import-boundaries-are-one-registry-judged-resolved.md))
refuses every other import across a boundary, and a vendor SDK imported
outside that vendor's integration folder, each refusal saying what to do
instead. One process keeps a write and its audit entry in one transaction,
which a split would lose.

## Options considered

- **Microservices**, one service per capability: boundaries enforced by the
  network, at the cost of a deployment, a database or schema and a contract
  per service, distributed transactions, and an audit entry that can no longer
  share the transaction of the change it records.
- **Layered by type** — every route in `routes/`, every query in
  `queries/`, every table in `schema/`: easy to start, but nothing says which
  capability owns a table, and any file may read any other's.
- **A modular monolith**: one process, one database, the code split into
  modules with boundaries a tool checks.

## Consequences

- A module is a folder: adding one needs no deployment, contract or
  database of its own, and the architecture document lists the modules in
  dependency order.
- Modules share one database and one release: a module cannot be scaled
  or deployed alone, and a slow query of one is felt by all.
- The boundaries hold only as far as the import registry describes them;
  a new composition root or a new vendor SDK is added there.
- A module can later be extracted into a service along a boundary that
  already exists, its public entry point becoming the contract.
