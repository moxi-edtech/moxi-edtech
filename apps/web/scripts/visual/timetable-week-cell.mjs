import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const url=(process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/timetable-week-cell.html";
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 page.setDefaultTimeout(10000);
 await page.goto(url);
 const slot=key=>page.locator(`[data-timetable-slot="${key}"]`);
 const grid=async()=>JSON.parse(await page.getByTestId("grid").textContent());
 const actions=page.locator("[data-lesson-actions]"),notice=page.locator("[data-timetable-change]"),blocked=page.locator("[data-joint-blocked]");
 const open=key=>slot(key).getByRole("button",{name:/^Acções da aula/}).click();
 await slot("Segunda-tempo-1").waitFor();
 const initial=await grid();

 // Uma aula conjunta ou em conflito não estica as aulas ao lado.
 const alturas=await page.locator("[data-timetable-slot] [aria-roledescription=draggable]").evaluateAll(nodes=>[...new Set(nodes.map(node=>Math.round(node.getBoundingClientRect().height)))]);
 assert.deepEqual(alturas,[84],"as aulas têm todas o mesmo tamanho");
 // A semana de seis tempos cabe num ecrã de 1000 px.
 const height=await page.locator("fieldset").evaluate(node=>node.getBoundingClientRect().height);
 assert.ok(height<900,`quadro semanal com ${height}px`);

 // Clicar pega na disciplina; o arrasto não pode engolir o clique.
 const card=page.locator("[data-discipline-card]").nth(3);
 await card.click();
 assert.equal(await card.getAttribute("aria-pressed"),"true");
 await slot("Sexta-tempo-6").click();
 assert.equal((await grid())["Sexta-tempo-6"],"d3");
 await page.keyboard.press("Escape");
 await slot("Sexta-tempo-6").focus();await page.keyboard.press("Control+z");
 assert.deepEqual(await grid(),initial);

 // Uma faixa de acções de cada vez; Esc fecha e devolve o foco à célula.
 await open("Segunda-tempo-1");
 assert.equal(await actions.count(),1);
 await page.keyboard.press("Escape");
 assert.equal(await actions.count(),0);
 await page.waitForFunction(()=>document.activeElement?.getAttribute("data-timetable-slot")==="Segunda-tempo-1");

 // Com rato, "Mover aula" não aparece: arrastar já move e troca. O foco segue para a primeira acção visível.
 await open("Segunda-tempo-1");
 assert.equal(await actions.getByText("Mover aula",{exact:true}).isVisible(),false);
 assert.equal(await page.evaluate(()=>document.activeElement?.textContent),"Trocar disciplina");
 await page.keyboard.press("Escape");
 // Em ecrã táctil mantém-se, e o aviso desfaz exactamente esta alteração.
 const toque=await browser.newPage({viewport:{width:1024,height:1000},hasTouch:true,isMobile:true});toque.setDefaultTimeout(10000);
 await toque.goto(url);await toque.getByRole("button",{name:"Semana"}).tap();
 const celula=key=>toque.locator(`[data-timetable-slot="${key}"]`),estado=async()=>JSON.parse(await toque.getByTestId("grid").textContent());
 const mover=async key=>{await celula(key).getByRole("button",{name:/^Acções da aula/}).tap();await toque.locator("[data-lesson-actions]").getByRole("button",{name:"Mover aula"}).tap();};
 await mover("Segunda-tempo-1");
 // Uma aula conjunta não é oferecida como destino de uma troca.
 assert.equal(await celula("Quarta-tempo-1").getByRole("button",{name:/^Trocar aqui/}).count(),0);
 await celula("Terça-tempo-1").getByRole("button",{name:/^Trocar aqui/}).tap();
 const now=await estado();
 assert.equal(now["Terça-tempo-1"],initial["Segunda-tempo-1"]);assert.equal(now["Segunda-tempo-1"],initial["Terça-tempo-1"]);
 await toque.locator("[data-timetable-change]").getByRole("button",{name:"Desfazer"}).tap();
 assert.deepEqual(await estado(),initial);
 // Telemóvel, "Por dia": mover para outro dia.
 await toque.setViewportSize({width:390,height:844});await toque.getByRole("button",{name:"Por dia"}).tap();
 await toque.getByRole("button",{name:"Segunda",exact:true}).tap();await celula("Segunda-tempo-1").getByRole("button",{name:"Mover aula"}).tap();
 await toque.getByRole("button",{name:"Sexta",exact:true}).tap();await celula("Sexta-tempo-6").getByRole("button",{name:"Mover aqui"}).tap();
 assert.equal((await estado())["Sexta-tempo-6"],initial["Segunda-tempo-1"]);assert.equal((await estado())["Segunda-tempo-1"],null);
 await toque.close();

 // Retirar e desfazer.
 await open("Quinta-tempo-3");
 await actions.getByRole("button",{name:"Retirar"}).click();
 assert.equal((await grid())["Quinta-tempo-3"],null);
 await notice.getByRole("button",{name:"Desfazer"}).click();
 assert.deepEqual(await grid(),initial);

 // Professor e tempo continuam acessíveis a partir da célula.
 await open("Segunda-tempo-2");await actions.getByRole("button",{name:"Trocar professor"}).click();
 assert.equal(await page.getByTestId("log").textContent(),`professor:${initial["Segunda-tempo-2"]}:Segunda-tempo-2`);
 await open("Segunda-tempo-2");await actions.getByRole("button",{name:/^Editar tempo/}).click();
 assert.equal(await page.getByTestId("log").textContent(),"time:Segunda-tempo-2");

 // Aula conjunta: nenhum caminho a altera só nesta turma.
 const joint="Quarta-tempo-1";
 await open(joint);
 for(const name of ["Mover aula","Trocar disciplina","Retirar"])assert.equal(await actions.getByRole("button",{name}).count(),0,name);
 await actions.getByRole("button",{name:"Editar em todas as turmas"}).click();
 assert.equal(await page.getByTestId("log").textContent(),"joint:edit:"+joint);
 await open(joint);await actions.getByRole("button",{name:"Separar esta turma"}).click();
 assert.equal(await page.getByTestId("log").textContent(),"joint:separate:"+joint);
 await slot(joint).focus();await page.keyboard.press("Delete");
 assert.match(await blocked.textContent(),/12\.ª B/);assert.deepEqual(await grid(),initial,"Delete");
 await blocked.getByRole("button",{name:"Fechar"}).click();
 // Colocar outra disciplina por cima.
 await card.click();await slot(joint).click({position:{x:4,y:4}});
 assert.deepEqual(await grid(),initial,"colocar");await page.keyboard.press("Escape");
 // Arrastar, nos dois sentidos.
 const drag=async(from,to)=>{
  const a=await slot(from).locator("[aria-roledescription=draggable]").boundingBox(),b=await slot(to).boundingBox();
  await page.mouse.move(a.x+a.width/2,a.y+12);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+30,{steps:12});await page.waitForTimeout(80);await page.mouse.up();await page.waitForTimeout(400);
 };
 await drag(joint,"Quinta-tempo-1");assert.equal(await blocked.count(),1);assert.deepEqual(await grid(),initial,"arrastar conjunta");
 await drag("Quinta-tempo-1",joint);assert.deepEqual(await grid(),initial,"arrastar para conjunta");
 await drag("Quinta-tempo-1","Quinta-tempo-2");assert.notDeepEqual(await grid(),initial,"arrasto normal continua");
 await notice.getByRole("button",{name:"Desfazer"}).click();
 // Vista por dia: o selector também respeita a regra.
 await page.getByRole("button",{name:"Por dia"}).click();await page.getByRole("button",{name:"Quarta",exact:true}).click();
 await slot(joint).locator("select").selectOption("");
 assert.deepEqual(await grid(),initial,"selector diário");
 assert.equal(await slot(joint).locator("select").inputValue(),initial[joint]);
 console.log(`PASS week cell: ${Math.round(height)}px, click pick, one action strip, visible undo, joint lesson never changed in one class only`);
}finally{await browser.close();}
