# Chatty

[My Notes](notes.md)

This application aims to help users learn a new language through dynamic practice and conversation. Users have the opportunity to chat with a personalized chatbot that introduces new words in the target language, stores their progress, and provides language learning tasks of an appropriate difficulty. Users are also able to look at lists of vocabulary they have learned and complete short reading comprehension questions that align with where they are at in the learning process. Studies show that a language is best learned through active conversation - in the age of multilingual AI, why aren't we all doing it this way?


### Elevator pitch

Everybody knows that we learn languages best by chatting with real speakers - not textbooks, not repetitive multiple choice questions. Organic conversations with real feedback and real participation are effective but often hard to find, though. So how about we create them? The most current AI-driven Text-to-Speech and Speech-to-Speech models are proficient in dozens of languages already, and provide the perfect foundation for a live, intelligent chat partner who can really help you learn. Chatty app is the first place to implement this. No need to study, no need to stress, just chat :)

### Design

![Design image](a.jpeg)
![Design image](b.jpeg)
![Design image](c.jpeg)

These sketches show three of the main pages of the application.


### Key features

- Authentication allows users to securely create accounts and access information from previous sessions
- Chat feature backed by an LLM and a speech-to-speech provider enables users to speak and listen live and get live feedback 
- Database stores auth data as well as learning progress, including vocab and grammar skills, for each user
- Different feedback levels allow users to customize whether they want a low-stakes practice experience or a rigorous constructive criticism session
- Dark theme and light theme are offered to improve visual experience

### Technologies

I am going to use the required technologies in the following ways.

- **HTML** - This will provide the backbone of the page. There will be 4 pages: a login/signup page, a progress page that shows the skills they have mastered and in progress, a chat page that allows them to talk live with an AI, and a challenge page that shows a daily task.
- **CSS** - CSS will implement the light theme and dark theme, as well as the other color scheme elements. Buttons will have my signature animated hover gradient to make the site feel high-tech and interactive.
- **React** - React components allow users to switch between the HTML pages via buttons. Vocab words on the progress page are react components as well, so when you click on them it shows the definition and changes the color depending on how well you have mastered it.  
- **Service** - The app will connect to several external APIs, including Gemini or GPT as the LLM providing text, and ElevenLabs to provide the text-to-speech service. The ElevenLabs v2 model is cheap and supports 29 languages. It can be accessed here: [Link](https://elevenlabs.io/docs/overview/models).
- **DB/Login** - The authentication page will connect to the database through the backend to securely store logins, alongside progress scores and transcripts of that user's conversations. 
- **WebSocket** - ElevenLabs uses WebSocket to facilitate the live communication between the user and the LLM. That is how real-time conversation is made possible. I could also implement a leaderboard that shows other users who have practiced today based on participation levels that updates in real-time using WebSocket.

## 🚀 Specification Deliverable

> [!NOTE]
> Fill in this sections as the submission artifact for this deliverable. You can refer to this [example](https://github.com/webprogramming260/startup-example/blob/main/README.md) for inspiration.

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Git commit requirement)
- [x] Proper use of Markdown
- [x] A concise and compelling elevator pitch
- [x] Description of key features
- [x] Description of how you will use each technology including your 3rd party API and use of WebSocket
- [x] One or more rough sketches of your application. Images must be embedded in this file using Markdown image references.

## 🚀 AWS deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] **Rented EC2 server** - I completed this part of the deliverable.
- [x] **Leased domain name** - I completed this part of the deliverable.
- [x] **Server accessible** from my domain: [https://chat260.click](https://chat260.click) 

## 🚀 HTML deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **HTML pages** - Created 4 HTML pages that represent the different views of the product - home (index.html), login, chat, and progress.
- [x] **Proper HTML element usage** - Includes a body, main, nav bar, header, and footer on each page, along with buttons, text entries, and a table.
- [x] **Links** - includes a link to my github repo in the footer of each page, and links to each of the other pages in the nav.
- [x] **Text** - Text introduces the application on the homepage, and explains the function of each individual page.
- [x] **3rd party API placeholder** - The button on the chat page, along with the login and sign up buttons, represent places where calls will be made to the ElevenLabs API and database.
- [x] **Images** - added my logo to the footer .
- [x] **Login placeholder** - includes a placeholder for username and password text, and dummy sign up/log in buttons. 
- [x] **DB data placeholder** - the "progress" tab shows sample vocab that will appear based on words that the user has learned, stored in the database.
- [x] **WebSocket placeholder** - The part that uses websocket is the chat feature, which will be kicked off by pushing the button found in chat.html.

## 🚀 CSS deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **Visually appealing colors and layout. No overflowing elements.** - I chose theme colors and made sure the elements display well on various browser sizes and phone screens
- [x] **Use of a CSS framework** - I set up my project to use Tailwind and styled elements with Tailwind.
- [x] **All visual elements styled using CSS** - Each page and element has its own styling.
- [x] **Responsive to window resizing using flexbox and/or grid display** - Flex display is used so that on mobile the header links display underneath the page title instead of getting squished next to it or overflowing
- [x] **Use of a imported font** - Playwrite BE WAL is used for artistic heading text in the homepage.
- [x] **Use of different types of selectors including element, class, ID, and pseudo selectors** - Includes element styling, including for body, h2, and a tags, and styles most elements based on class since that is what Tailwind is best configured for. Id styling is used for the blobs in the background that have individual keyframe animations.

## 🚀 React part 1: Routing deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **Bundled using Vite** - I installed Vite and used it to bundle my project
- [x] **Components** - Each page is now a component loading my repo into a single-page application
- [x] **Router** - I used routing so all pages can navigate to all other pages

## 🚀 React part 2: Reactivity deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **All functionality implemented or mocked out** - The chat window, login functionality, and messaging system are mocked out. 
- [x] **Hooks** - I used hooks to implement several aspects of the reactivity, including the logic for the message window to make sure that the most recent message is always visible.

## 🚀 Service deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **Node.js/Express HTTP service** - Node and Express are used to serve the backend.
- [x] **Static middleware for frontend** - Express's static middleware is used as described in the course materials.
- [x] **Calls to third party endpoints** - An API key is used to start a chat with an LLM.
- [x] **Backend service endpoints** - The backend has support for auth functionality and sending user data (progress, chats) to the frontend.
- [x] **Frontend calls service endpoints** - Frontent calls auth services as well as loading user's progress and chat history.
- [x] **Supports registration, login, logout, and restricted endpoint** - the endpoints that load a user's progress and chat history are restricted to logged in users.
- [x] **Uses BCrypt to hash passwords** - BCrypt is used to hash passwords.

## 🚀 DB deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **Stores data in MongoDB** - User data, including auth data and progress/activity data, are stored in MongoDB.
- [x] **Stores credentials in MongoDB** - Credentials (passwords are hashed with BCrypt) are stored in the MongoDB as well.

## 🚀 WebSocket deliverable

For this deliverable I did the following. I checked the box `[x]` and added a description for things I completed.

- [x] I completed the prerequisites for this deliverable (Simon deployed, GitHub link, Git commits)
- [x] **Backend listens for WebSocket connection** - The backend websocket server listens for connections.
- [x] **Frontend makes WebSocket connection** - The frontend chat component connects to the websocket server to upgrade the connection to websocket.
- [x] **Data sent over WebSocket connection** - The user's audio is sent to Elevenlabs, which sends response audio back.
- [x] **WebSocket data displayed** - Data is received as raw audio files played through the browser.
- [x] **Application is fully functional** - My application is fully functional!
