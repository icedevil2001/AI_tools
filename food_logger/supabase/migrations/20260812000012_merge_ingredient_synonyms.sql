-- Merge ingredients that are the same thing under different names.
--
-- The diary accumulated "Niacin", "nicotinamide" and "Vitamin B3" as three
-- separate ingredients, because a model reading a packet reports what the
-- packet says and labels are legally obliged to use chemical names. Every count
-- the analysis produces is per ingredient row, so one food split three ways
-- became three findings too weak to notice instead of one worth acting on.
--
-- lib/ingredients/synonyms.ts stops new ones arriving. This migration fixes the
-- rows already stored. The mapping below is GENERATED from that file -- if the
-- two ever disagree, regenerate rather than editing this by hand.
--
-- Ordering matters: meal_ingredients references ingredients with `on delete
-- restrict`, so every link has to be repointed before the redundant row can go.

create temporary table ingredient_synonym_merge (
  from_key   text primary key,
  canonical  text not null,
  display    text not null
) on commit drop;

insert into ingredient_synonym_merge (from_key, canonical, display) values
  ('retinyl acetate', 'vitamin a', 'Vitamin A'),
  ('retinyl palmitate', 'vitamin a', 'Vitamin A'),
  ('retinol', 'vitamin a', 'Vitamin A'),
  ('thiamin', 'vitamin b1', 'Vitamin B1'),
  ('thiamine', 'vitamin b1', 'Vitamin B1'),
  ('thiamin hydrochloride', 'vitamin b1', 'Vitamin B1'),
  ('thiamine hydrochloride', 'vitamin b1', 'Vitamin B1'),
  ('thiamin b1', 'vitamin b1', 'Vitamin B1'),
  ('riboflavin', 'vitamin b2', 'Vitamin B2'),
  ('riboflavin b2', 'vitamin b2', 'Vitamin B2'),
  ('niacin', 'vitamin b3', 'Vitamin B3'),
  ('nicotinamide', 'vitamin b3', 'Vitamin B3'),
  ('niacinamide', 'vitamin b3', 'Vitamin B3'),
  ('nicotinic acid', 'vitamin b3', 'Vitamin B3'),
  ('calcium d pantothenate', 'vitamin b5', 'Vitamin B5'),
  ('pantothenic acid', 'vitamin b5', 'Vitamin B5'),
  ('pyridoxine hydrochloride', 'vitamin b6', 'Vitamin B6'),
  ('pyridoxine', 'vitamin b6', 'Vitamin B6'),
  ('d biotin', 'biotin', 'Biotin'),
  ('vitamin b7', 'biotin', 'Biotin'),
  ('pteroylmonoglutamic acid', 'folic acid', 'Folic acid'),
  ('folate', 'folic acid', 'Folic acid'),
  ('vitamin b9', 'folic acid', 'Folic acid'),
  ('cyanocobalamin', 'vitamin b12', 'Vitamin B12'),
  ('l ascorbic acid', 'vitamin c', 'Vitamin C'),
  ('ascorbic acid', 'vitamin c', 'Vitamin C'),
  ('cholecalciferol', 'vitamin d', 'Vitamin D'),
  ('ergocalciferol', 'vitamin d', 'Vitamin D'),
  ('vitamin d3', 'vitamin d', 'Vitamin D'),
  ('dl tocopheryl acetate', 'vitamin e', 'Vitamin E'),
  ('tocopheryl acetate', 'vitamin e', 'Vitamin E'),
  ('tocopherol', 'vitamin e', 'Vitamin E'),
  ('vitamin e tocopherol', 'vitamin e', 'Vitamin E'),
  ('phytomenadione', 'vitamin k', 'Vitamin K'),
  ('phylloquinone', 'vitamin k', 'Vitamin K'),
  ('sodium chloride', 'salt', 'Salt'),
  ('ferrous lactate', 'iron', 'Iron'),
  ('ferrous sulphate', 'iron', 'Iron'),
  ('ferrous fumarate', 'iron', 'Iron'),
  ('zinc sulphate', 'zinc', 'Zinc'),
  ('zinc oxide', 'zinc', 'Zinc'),
  ('potassium iodide', 'iodine', 'Iodine'),
  ('sodium selenite', 'selenium', 'Selenium'),
  ('copper gluconate', 'copper', 'Copper'),
  ('copper sulphate', 'copper', 'Copper'),
  ('manganese sulphate', 'manganese', 'Manganese'),
  ('chromium chloride', 'chromium', 'Chromium'),
  ('natural flavour', 'flavouring', 'Flavouring'),
  ('natural flavor', 'flavouring', 'Flavouring'),
  ('artificial flavour', 'flavouring', 'Flavouring'),
  ('artificial flavor', 'flavouring', 'Flavouring'),
  ('flavour', 'flavouring', 'Flavouring'),
  ('flavor', 'flavouring', 'Flavouring'),
  ('flavoring', 'flavouring', 'Flavouring'),
  ('color', 'colouring', 'Colouring'),
  ('coloring', 'colouring', 'Colouring'),
  ('colour', 'colouring', 'Colouring'),
  ('fiber', 'fibre', 'Fibre'),
  ('dietary fibre', 'fibre', 'Fibre'),
  ('dietary fiber', 'fibre', 'Fibre'),
  ('sulfite', 'sulphite', 'Sulphites'),
  ('confectioner sugar', 'icing sugar', 'Icing sugar'),
  ('powdered sugar', 'icing sugar', 'Icing sugar'),
  ('cilantro', 'coriander', 'Coriander'),
  ('coriander leaf', 'coriander', 'Coriander'),
  ('eggplant', 'aubergine', 'Aubergine'),
  ('zucchini', 'courgette', 'Courgette'),
  ('garbanzo bean', 'chickpea', 'Chickpea'),
  ('scallion', 'spring onion', 'Spring onion'),
  ('green onion', 'spring onion', 'Spring onion'),
  ('arugula', 'rocket', 'Rocket'),
  ('shrimp', 'prawn', 'Prawn'),
  ('molasses', 'treacle', 'Treacle'),
  ('black treacle', 'treacle', 'Treacle'),
  ('soya lecithin', 'soy lecithin', 'Soy lecithin'),
  ('lecithin', 'soy lecithin', 'Soy lecithin'),
  ('msg', 'monosodium glutamate', 'Monosodium glutamate'),
  ('e621', 'monosodium glutamate', 'Monosodium glutamate'),
  ('sodium bicarbonate', 'bicarbonate soda', 'Bicarbonate of soda'),
  ('bicarbonate of soda', 'bicarbonate soda', 'Bicarbonate of soda'),
  ('baking soda', 'bicarbonate soda', 'Bicarbonate of soda');

-- The canonical row may not exist yet: a diary can hold "nicotinamide" without
-- ever having seen "Vitamin B3".
insert into foodlog.ingredients (name, normalized_name)
select distinct m.display, m.canonical
from ingredient_synonym_merge m
where exists (
  select 1 from foodlog.ingredients i where i.normalized_name = m.from_key
)
on conflict (normalized_name) do nothing;

-- Repoint every link. `do nothing` because a single meal can legitimately
-- contain both spellings -- a cereal listing both "Niacin" and "Vitamin B3" --
-- and the primary key on (meal_id, ingredient_id) would reject the duplicate.
insert into foodlog.meal_ingredients
  (meal_id, ingredient_id, source, confidence, quantity_note, created_at)
select mi.meal_id, canon.id, mi.source, mi.confidence, mi.quantity_note, mi.created_at
from foodlog.meal_ingredients mi
join foodlog.ingredients old on old.id = mi.ingredient_id
join ingredient_synonym_merge m on m.from_key = old.normalized_name
join foodlog.ingredients canon on canon.normalized_name = m.canonical
on conflict (meal_id, ingredient_id) do nothing;

delete from foodlog.meal_ingredients mi
using foodlog.ingredients old, ingredient_synonym_merge m
where old.id = mi.ingredient_id
  and m.from_key = old.normalized_name;

delete from foodlog.ingredients i
using ingredient_synonym_merge m
where i.normalized_name = m.from_key;

-- Finally, give the surviving rows the name a person would say rather than
-- whichever spelling happened to be seen first.
update foodlog.ingredients i
set name = m.display
from ingredient_synonym_merge m
where i.normalized_name = m.canonical
  and i.name <> m.display;
