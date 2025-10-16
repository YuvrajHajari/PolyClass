# PolyClass 📚

A serverless web application that provides real-time voice and text translation for a multilingual classroom environment. Built on AWS.

## ✨ Features

* **Teacher Dashboard:** Record audio lessons directly in the browser.
* **Student Dashboard:** View lessons and select a preferred language.
* **Speech-to-Text:** The teacher's voice is transcribed into text using the browser's Web Speech API.
* **Automatic Translation:** Lesson transcripts are translated into multiple languages using **AWS Translate**.
* **Text-to-Speech:** Translated text is converted back into natural-sounding audio using **AWS Polly**.
* **Keyword Analysis:** Important keywords are automatically extracted from lessons and translated using **AWS Comprehend**.
* **Custom Lesson Titles:** Teachers can name their lessons for easy identification.
* **Subject Organization:** Lessons are categorized by subject (English, Math, Science).

## 🛠️ Technology Stack

* **Frontend:** HTML, CSS, Vanilla JavaScript
* **Backend:** AWS Lambda (Node.js)
* **Cloud Services:**
    * **Amazon S3:** For storing all original transcripts, translated text, and audio files.
    * **Amazon Translate:** For text translation.
    * **Amazon Polly:** For text-to-speech synthesis.
    * **Amazon Comprehend:** For key phrase extraction.
    * **Amazon API Gateway:** To create a RESTful API endpoint for the Lambda function.
