const path = require('path');
const express = require('express');
const createSessionMiddleware = require('./config/session');
const { ensureCsrfToken, verifyCsrfToken } = require('./middlewares/csrf');
const { attachCurrentUser } = require('./middlewares/require-auth');
const routes = require('./routes');
const notFoundHandler = require('./middlewares/not-found');
const errorHandler = require('./middlewares/error-handler');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(createSessionMiddleware());
app.use(ensureCsrfToken);
app.use(attachCurrentUser);
app.use(verifyCsrfToken);

app.use(routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
