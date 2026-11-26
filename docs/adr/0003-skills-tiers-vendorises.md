# Skills tiers vendorisés à un commit précis

Les skills tiers (d'abord `mattpocock/skills`, MIT) sont copiés dans `.agents/skills/` au commit noté
dans `.agents/vendored-skills.json`, licence comprise ; `just update-skills` les avance et produit un
diff relu avant commit. Écarté : l'installation à la volée (`npx skills add`, marketplace), qui change
sans relecture les prompts exécutés par des agents. Pourquoi : un skill est du code exécuté avec les
droits de l'agent ; sa provenance et ses changements doivent être traçables, en particulier en
entreprise.
