// The long demo report for "Summarise this page": long enough that Gemini Nano summarizes it in several parts, with
// headings for the part breaks and numbers and quotes for the grounding checks. Invented: places, people and figures.

export interface LongreadSection { heading?: string; paragraphs: string[] }

export const LONGREAD: { title: string; byline: string; date: string; dek: string; sections: LongreadSection[] } = {
  title: 'Bringing back Hollow Creek: a year on the river',
  byline: 'By Tomas Reyna, Demo Gazette',
  date: 'November 26, 2026',
  dek: 'A buried town creek was opened up a year ago. What was built, what was measured, what went wrong, and what the neighbours think.',
  sections: [
    {
      paragraphs: [
        'For most of the last century, Hollow Creek was easy to miss. It ran under two car parks, a rail yard and the back of the old tannery, and where it did see daylight it was a straight concrete channel with a chain-link fence on either side. People who grew up in Easton Vale talk about it the way you talk about a road you never use. "I lived four streets away for thirty years and I could not have told you where it went," said Nadia Ferrow, who now chairs the Friends of Hollow Creek.',
        'That changed in October 2025, when the city, the regional water board and a group of local volunteers began a two-year project to open up 2.4 kilometres of the creek, take out the concrete and give the water room to spread. This report looks back on the first full year: what was built, what was measured, what went wrong, and what the people who live along the creek think of it now.',
        'It draws on the project\'s monthly water tests, the council\'s spending reports, two public meetings, and interviews with more than twenty residents, scientists, engineers and volunteers. Where the numbers are early or uncertain, we say so. The project\'s own scientists are the first to warn that one year is a short time in the life of a river.',
      ],
    },
    {
      heading: 'A creek that disappeared',
      paragraphs: [
        'Hollow Creek rises in the hills north of town and runs for about 11 kilometres before it joins the Vale River. For most of that length it is a small, clear stream. The trouble starts in the last 3 kilometres, where it reaches the town. In 1931, after a flood that put the market square under a metre of water, engineers straightened the channel and lined it with concrete. In the 1960s, two sections were covered over entirely to make room for parking.',
        'The concrete did its main job. The town did not see a flood like the one in 1931 again for more than fifty years. But a lined channel carries water away fast and gives nothing back. In summer the creek ran thin and warm, and in heavy rain it rose quickly and carried litter, oil and silt straight into the river. Fish surveys in the 1990s found almost nothing living in the town section apart from a few tolerant minnows.',
        'By the 2010s the concrete itself was failing. A 2019 inspection found cracks along 60 percent of the lined channel and two places where the walls had started to lean. Repairing it like for like was priced at 3.1 million dollars. That number, more than any argument about nature, is what started the conversation about doing something different.',
        '"Nobody walked into the first meeting saying, let\'s rewild the creek," said Paul Mendez-Hart, the city engineer who led the early studies. "We walked in saying, we have a crumbling wall and a budget problem. The idea of taking the wall out altogether came later, and to be honest a lot of us thought it was a bit mad."',
        'The case for opening the creek rested on three claims. A natural channel with a wide floodplain would hold back flood water rather than speed it up. Plants and gravel would clean the water as it passed. And a green corridor through the middle of town would be worth more to residents than two car parks. The first year was meant to test all three.',
      ],
    },
    {
      heading: 'The plan and the money',
      paragraphs: [
        'The plan approved by the council in June 2025 split the work into four reaches, named after the streets they run beside: Mill Lane, Tannery Row, Station Walk and the Lower Meadows, where the creek meets the river. Each reach would lose its concrete, get a new winding channel, and gain a strip of land on each side that could flood safely.',
        'The total budget for both years was 4.6 million dollars. The regional water board agreed to pay 2.2 million, on the condition that the project showed a measurable improvement in water quality by the end of the second year. The city put in 1.5 million, most of which had been set aside for the wall repair. The rest, about 900,000 dollars, came from a state grant for flood protection and from a community fund that raised money door to door.',
        'One of the two car parks, behind Tannery Row, was closed for good, losing 140 spaces. The other, at Station Walk, was rebuilt with a smaller footprint and kept 85 of its 120 spaces. Shop owners on Tannery Row were promised a free shuttle from the river car park for the length of the works and a review of parking after one year.',
        'The plan set targets. By the end of the second year, the project should cut the peak flow at the Mill Lane bridge in a typical heavy storm by at least 20 percent, bring summer water temperatures in the town section down by 2 degrees, and raise the dissolved oxygen in the water to a level that can support trout for most of the year. It also promised to plant 3,000 native trees and shrubs.',
        '"We wrote the targets down on purpose," said Lena Haugland, the water board\'s project lead. "If you only promise that things will be nicer, you can never be wrong. We wanted to be able to come back in two years and say clearly whether it worked."',
      ],
    },
    {
      heading: 'Breaking the concrete',
      paragraphs: [
        'Work began on Mill Lane in October 2025. Breaking out the old channel turned out to be the easy part. Underneath it, crews found a tangle of old pipes, two of them still carrying storm water from streets nobody had mapped, and about 400 tonnes of soil polluted with tar from the old gas works. Removing that soil cost 310,000 dollars more than planned and added six weeks to the schedule.',
        'The new channel was shaped by machines and then finished by hand. Instead of a straight line, it now bends five times in the Mill Lane reach, with shallow riffles of gravel between deeper pools. The banks were cut back to a gentle slope and covered with coir matting, a mat of coconut fibre that holds the soil in place while plants take root.',
        'Crews reused as much material as they could. Around 70 percent of the broken concrete was crushed on site and used as the base for new footpaths. Large slabs were set into the banks at two bends to protect them from erosion. Old bricks from a demolished pump house now form a low wall at the Mill Lane entrance, with the date 1931 still visible on one of them.',
        'By March 2026, Mill Lane and Tannery Row were done. Station Walk followed in June, after a delay caused by a dispute over a fence line with the rail operator. The Lower Meadows reach, the largest and most complicated, was started in August and is about half finished. It is due to be completed by May 2027.',
        '"The first time the water ran through the new channel, people came out of their houses to watch," said Marta Lindqvist, who has lived on Mill Lane since 1988. "It was a Tuesday, it was raining, and there must have been fifty of us standing on the bridge. I don\'t think anyone had looked at that creek in years."',
      ],
    },
    {
      heading: 'What the volunteers did',
      paragraphs: [
        'From the start, the project relied on volunteers. The Friends of Hollow Creek, which had about 30 members when the plan was approved, now has more than 400. Volunteers did most of the planting, all of the litter picking, and a large share of the monthly water testing.',
        'Over the year, volunteers planted 2,150 trees and shrubs, mostly willow, alder, hazel and dogwood, along with 9,000 smaller plants in the wet margins. About 18 percent of the trees died in a dry spell in July, a loss the project\'s ecologists say is normal for a first year. They have been replaced with sturdier stock grown in a community nursery at the Hollow Creek Institute.',
        'Litter picks pulled 6.8 tonnes of rubbish out of the creek and its banks in twelve months. The most common items were plastic bottles, food wrappers and, oddly, traffic cones: 47 of them, some of which appear to have been in the old covered section for decades. A shopping trolley found in the Tannery Row culvert was dated by its design to the late 1970s.',
        'Volunteers also run the creek\'s citizen science programme. Every month, teams of two take water samples at six fixed points and test them for temperature, oxygen, nitrate and clarity using simple field kits. Twice a year, they count the small animals living in the gravel, such as mayfly and caddisfly larvae, which are good signs of clean water.',
        '"The kits are not lab grade, and we never pretend they are," said Dr Ines Varga, the freshwater ecologist at the Hollow Creek Institute who trains the volunteers. "But they are consistent, they are done in the same places every month, and they agree well with the lab samples the water board takes four times a year. That is what makes them useful."',
        'The programme has also changed who comes to the creek. The Institute now runs a weekly session for secondary school students, and two local primary schools have adopted a stretch of bank each. Volunteer hours logged over the year came to just over 11,000, which the council values at roughly 290,000 dollars of work.',
      ],
    },
    {
      heading: 'Water quality, month by month',
      paragraphs: [
        'The water results are the part of the project that the water board will judge most closely, and they are mixed but encouraging. In the reaches that were finished early, the improvement is clear. Further downstream, where the creek still runs through unfinished works, it is harder to see.',
        'Temperature has moved the most. In July 2025, before the works, the average afternoon water temperature at the Tannery Row test point was 23.4 degrees. In July 2026 it was 21.1 degrees, a fall of 2.3 degrees, which already meets the two-year target at that point. The ecologists credit shade from the new planting and cooler water seeping in from the banks, though they caution that July 2026 was also slightly cooler than the year before.',
        'Dissolved oxygen, which fish need to breathe, rose at every finished test point. At Mill Lane, the summer average went from 5.9 to 7.6 milligrams per litre. Trout generally need at least 6 milligrams per litre to do well, so Mill Lane now clears that bar for most of the summer. At Station Walk, which was finished only in June, the change was smaller: from 5.6 to 6.2.',
        'Nitrate, which comes mainly from fertiliser and old sewer leaks, has barely moved. The average across all six points was 4.1 milligrams per litre before the works and 3.9 after. "Nitrate is a catchment problem, not a channel problem," Varga said. "You cannot plant your way out of it in the last three kilometres. It needs work upstream, on the farms and in the old sewers, and that is outside this project."',
        'Clarity has been the most frustrating measure. During construction, disturbed soil turned the water brown after every rain, and the Lower Meadows works are still doing so. On the finished reaches, the water now clears within a day of a storm, compared with three or four days before. Volunteers\' clarity readings at Mill Lane improved from 28 centimetres to 61 centimetres on average.',
        'The water board\'s own quarterly lab tests broadly agree. Its November 2026 report calls the results "a promising first year" but notes that "improvements are confined to completed reaches and should not yet be read as a trend." The full test will come at the end of the second year, when all four reaches have had a full season to settle.',
      ],
    },
    {
      heading: 'Fish, birds and a surprise visitor',
      paragraphs: [
        'Wildlife has returned faster than almost anyone expected. Electric fishing surveys, in which fish are briefly stunned, counted and released, found 7 species in the town section in September 2026, up from 2 in the last survey in 2019. They included brown trout, stone loach and bullhead, which need clean gravel to breed.',
        'Only a handful of the trout were young fish, which suggests that most moved up from the river rather than hatching in the creek. "That\'s exactly what we would expect in year one," said Dr Varga. "Fish move in first. If they start breeding here, that is the real sign, and we will look for it next autumn."',
        'Birds have followed the insects. The Easton Vale bird group logged 46 species along the creek over the year, compared with 19 in a count done before the works. Grey wagtails now nest under the Mill Lane bridge, and a kingfisher has been seen regularly at the Station Walk pool since August.',
        'The surprise came in October, when a motion camera set up by the school group at the Lower Meadows recorded an otter on three separate nights. Otters have not been recorded in the town for at least forty years. The project team asked people not to go looking for it, and the exact spot has been kept quiet.',
        '"The kids were beside themselves," said Joel Batista, a science teacher at Eastside Primary, whose class set up the camera. "They had been checking that camera every week for months and getting mostly foxes and one very confused cat. Then one Monday morning there it was. One of them asked if we could name it. We are still arguing about that."',
        'Not every new arrival has been welcome. Himalayan balsam, an invasive plant that crowds out native species, spread along the bare banks at Station Walk in the summer. Volunteers pulled it by hand in eight work parties. Two invasive crayfish, a kind that carries a disease fatal to native crayfish, were found near the river mouth and removed.',
      ],
    },
    {
      heading: 'Floods and the new wetland',
      paragraphs: [
        'The biggest test of the project\'s flood claims came on 14 February 2026, when 62 millimetres of rain fell on the catchment in eighteen hours. Only the Mill Lane reach was finished at the time. The creek rose fast, as it always has, but the new floodplain along Mill Lane filled with water as it was designed to, and the peak flow at the Mill Lane bridge was 17 percent lower than the model predicted for the old channel.',
        'Downstream, the story was less happy. At Tannery Row, still under construction, temporary barriers failed and water reached the back gardens of four houses. Nobody was hurt, and the project paid for the clean-up, but the event shook confidence. At a packed public meeting in March, several residents said they had been told the works would make flooding less likely, not more.',
        '"They were right to be angry," said Paul Mendez-Hart. "Our temporary works were not good enough for a storm of that size, and we should have planned for it. We changed the way we stage the work afterwards, and we now keep a crew on call whenever heavy rain is forecast."',
        'The second big storm, on 3 November 2026, was a fairer test. By then three of the four reaches were finished. Rainfall was similar, at 58 millimetres in sixteen hours. This time the peak flow at the Mill Lane bridge was 24 percent below the old-channel estimate, and no homes were flooded. The new wetland at Station Walk, a shallow basin that only fills in heavy rain, held an estimated 9,500 cubic metres of water at its peak.',
        'Engineers stress that two storms prove little on their own. Flood protection is judged over decades, and the real test will be a storm like the one in 1931. But the November result is already above the 20 percent target set for the end of the second year, and the water board has said it will count it in its review.',
      ],
    },
    {
      heading: 'The arguments',
      paragraphs: [
        'Not everyone is a convert. The loss of the Tannery Row car park remains the sharpest point of disagreement. Three of the eleven shops on Tannery Row say their takings fell during the works, and one, a hardware shop that had traded there since 1974, closed in April. Its owner blamed the lost parking; the council points out that the shop had been for sale since 2024.',
        'The free shuttle ran every 15 minutes from the river car park until September, when it was cut back to every 30 minutes to save money. A survey by the traders\' association in October found that 58 percent of shoppers who used to drive now walk or cycle to Tannery Row, and 21 percent said they come less often. The council has promised to review parking again in January.',
        'Some residents worry about safety. The open creek is deeper and faster in places than the old channel, and there are no fences along most of the new banks. The project chose low planting and gentle slopes instead of fences, arguing that fences hide the water and make the place feel unsafe. Two people have fallen in during the year, both at night and both without serious injury.',
        '"I love what they have done, I really do," said Teodor Albescu, whose garden backs onto Station Walk. "But I have two small children, and I would like a low fence along our stretch. I asked at the meeting and was told it would spoil the look. That\'s not a good enough answer for me." The council says it will add a low rail at three points identified in a safety review.',
        'There is also a quieter argument about who the creek is for. Rents on Mill Lane have risen faster than the town average this year, and some long-term tenants fear being priced out of the streets that the project has made more pleasant. Housing campaigners have asked the council to cap rent rises on council-owned flats along the creek, a request that is still under discussion.',
      ],
    },
    {
      heading: 'What it cost, and who paid',
      paragraphs: [
        'By the end of October 2026, the project had spent 3.4 million dollars of its 4.6 million budget. The polluted soil at Mill Lane, the delay at Station Walk and the February flood clean-up together added about 520,000 dollars to the expected cost, and the project\'s contingency fund of 400,000 dollars has been used up.',
        'To cover the gap, the council has moved 150,000 dollars from its road maintenance budget and cut the planned visitor centre at the Lower Meadows from a building to an open-sided shelter. The project team says it can still finish within the overall budget, but only just, and only if the Lower Meadows reach meets no surprises.',
        'Supporters point out that the alternative would not have been free. Rebuilding the concrete channel was priced at 3.1 million dollars in 2019, and the same work would cost an estimated 3.8 million today. That option would have brought none of the gains in water quality or wildlife and would have needed rebuilding again within fifty years.',
        'The community fund raised 186,000 dollars in its first year, mostly in small gifts. The largest single gift, 25,000 dollars, came from a retired teacher who asked only that a bench be placed where she used to walk her dog. The bench now sits at the second bend on Mill Lane.',
      ],
    },
    {
      heading: 'What comes next',
      paragraphs: [
        'The final year will be dominated by the Lower Meadows, where the creek meets the river. The plan there is the most ambitious of the four reaches: a wide wetland of about 4 hectares, a new footbridge, and an outdoor classroom for the Hollow Creek Institute. Work will pause between March and June to avoid disturbing nesting birds.',
        'The water board\'s two-year review is due in November 2027. If the targets are met, the board has said it will consider funding similar work on two other buried streams in the region. If they are not, the remaining payments could be cut.',
        'Upstream, a new partnership with eight farms will test whether buffer strips of grass and trees along field edges can bring nitrate levels down. It is a separate project with its own funding, but the creek\'s volunteers will extend their monthly testing to three new points above the town to measure the effect.',
        'For the people who walk along the creek every day, the arguments about targets and budgets feel far away. On a cold morning in late November, Marta Lindqvist stood on the Mill Lane bridge and watched the water slide over the gravel. "A year ago this was a ditch," she said. "Now I come here every morning. I know it\'s not finished. I know there are problems. But I would not want to go back."',
        'The project publishes its monthly water results and spending reports online, and the Friends of Hollow Creek meet on the first Saturday of every month at the Mill Lane entrance. New volunteers are welcome; boots are provided.',
      ],
    },
  ],
};
