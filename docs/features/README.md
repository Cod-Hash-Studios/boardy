# Features

One folder per module, named as the API module that carries the features' main
rule; one file per feature in it. A feature that touches several modules lives
in the one holding its main rule.

Each scenario has a code (`BRD-65`), and the tests that prove it name it. Change
what a feature does and its spec changes in the same pull request.
